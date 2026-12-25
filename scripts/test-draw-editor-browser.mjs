// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw, the editor in a real browser: the gestures, the safety of text,
// the keyboard, pages, a large drawing, the password and the load contract.
// The full-tier companion of test-draw-boot-browser.mjs (which is the quick
// load); this one may take up to about 25 seconds.
//
//   npm run build:single --prefix draw && node scripts/test-draw-editor-browser.mjs
//
// (PLAYWRIGHT_MODULE and CHROME_PATH choose the Playwright build and browser.)
//
// Every section opens the packaged file in its own browser context, with
// http(s) and WebSockets blocked and counted. Geometry is measured with
// getBoundingClientRect or read from the model, never from a style.
//
// WHAT THIS PROVES:
//   A. CONNECT. Pulling a shape's connect dot onto another shape makes an edge
//      glued at both ends; it follows a moved shape; deleting the shape leaves
//      the edge, with a free end.
//   B. TEXT IS TEXT. Markup typed into a note stays characters; a hostile
//      drawing (fill, kind, id, page colour) makes no element, runs no script
//      and asks the network for nothing.
//   C. KEYBOARD. Tab selects and announces; arrows nudge and coalesce into one
//      undo step; Enter edits the label, Escape commits it.
//   D. PAGES. A page is added, drawn on, undone away and redone back with what
//      was drawn on it.
//   E. SCALE. Of 7,000 items only what the camera sees is in the DOM; a pan
//      changes that set; `1` fits everything. Timings are printed, never
//      asserted.
//   F. PASSWORD. A protected file holds no plaintext, passes the splice gate,
//      opens only with its password, and stays encrypted when saved again.
//   G. REFUSALS. Another app's document and unreadable JSON are refused, never
//      replaced by a new drawing; a newer version's drawing opens read-only.
//   H. ACCESSIBILITY SURFACE. The outline lists every shape and selects from a
//      row; every button and swatch has a name.
//   I. IMPORT. A draw.io file chosen from the menu adds its pages in one undo
//      step and leaves the open page alone; its markup makes no element, its
//      addresses are never asked for, and what was lost is listed as text. A
//      file that cannot be read changes nothing. Entities, addresses of every
//      kind and a 1 GB compressed body are tried, the last by what the
//      browser's own decompressor was fed and gave back.
//   J. TURNING, WAYPOINTS, TOUCH. Each is one undo step and Escape puts it
//      back, by pointer, by keyboard and by finger; a turned shape is still
//      sized along its own sides. A pinch moves only the camera: what the
//      first finger had started is put back, and nothing is placed.
//   K. LANGUAGES. Choosing a language changes the words already on screen and
//      is remembered, without editing the drawing or entering the file; in the
//      audit language every word of the chrome comes out wrapped.
//   L. THE STILL. Its deleting script follows it at once; it shows with script
//      off; a hostile drawing puts no script, handler, link or address in it;
//      it keeps to its budget; repeated saves never pile stills up; and an
//      encrypted drawing has none, before or after it is opened again.
//   M. THE AUDIT LANGUAGE ELSEWHERE. The same for the dialogs, the import and
//      password toasts, the outline and the password screen.
//   Q. THE FORMAT PANEL. It shows the page, or the selection's sections; a
//      typed size and a scrubbed position each move what is drawn, as one
//      undo step; the kind's own colour and route are stored as no key; the
//      chevron gives the canvas the panel's room.
//   R. SMART GUIDES. A dragged shape lands on another's edge rather than the
//      grid when it is that close, with a guide drawn where they meet; in a
//      row it lands with equal gaps, marked; Alt suspends it all; the drag is
//      still one undo step.
//   O. SHAPES. Found by name, group or English name and placed by keyboard
//      alone; every new kind is drawn as itself, turns, and is in the saved
//      file, its still, and an SVG that becomes a PNG.
//
//   Xd. SAVING IS NOT SHARING. A new drawing, saved and reopened, asks for no
//      socket. Shared in one tab, every tab of that file is live and saves a
//      shared file, and a copy of it joins from another machine. Mutant: in
//      live.ts keep `armed` as a flag of its own, or drop tellTabs().
//   AR to AV. TWO PEOPLE AT ONCE, two tabs of one saved file. AR: a number or a
//      name being typed in the Format panel, or in a page's tab, is neither
//      taken nor lost when somebody else edits (typed or composed); Escape
//      shows the present value; its shape or page deleted, no other takes it.
//      AS: somebody renaming or recolouring the page, or adding, moving and
//      deleting others, ends no stroke, eraser, lasso, open picker or keyboard
//      connection; the page itself deleted ends it with a sentence. AT: both
//      type in one label, at several places and among equal letters: every
//      letter once, live, the caret where it was, one undo step, undo taking
//      back only one's own; a composed word is whole. AU: the shape or the page
//      typed in is deleted: the words go on, as free text or as a comment, with
//      a sentence, one undo step. AV: undo and redo leave the other's work.
//      (The orders and mixtures of undo are in scripts/test-draw-sync.ts.)
//   AQ. THE WHOLE BUILD (integration). What an audit of every branch together
//      found: presets inside the panel, one bar row at 1024 px, undo and a page
//      turn putting back a drag, Shift holding an axis off the grid, Save and
//      Present from a label, Escape and Ctrl+Z in the panel's fields, Find
//      beside the library, and what a draw.io file cannot hold said aloud.
//
//   N. PHONE WIDTH (360, 390 and 430 px). A drawing opens at a size its words
//      can be read at, and that view is not kept; "Fit the page" shows all of
//      it, clear of the bottom bar. The bar is one row, what can be pressed is
//      44 px and on screen, nothing scrolls sideways, and every tool and page
//      command is reached and named by keyboard. A wide window is as it was.
//   P. ROUTER. The golden routes, in this browser. A drawing with rule set 1
//      keeps it and its lines through a save; re-routing is asked for, by
//      keyboard, and is one undo step. A shape dragged into a line's way moves
//      the line while it is dragged, never the document. Turned shapes have
//      their dots. A newer build's drawing cannot get in by Replace from JSON,
//      bento.loadDoc or a kept copy, and opens read-only.
//   T. COMMANDS. A right-click on a shape, a connector and empty paper opens
//      that one's menu (the thing clicked is selected; paper clears it); a
//      row runs its command in one undo step; a right-drag pans and opens
//      nothing; Add here puts a shape where the menu was opened; a submenu
//      is walked by keyboard; Shift+F10 opens the selection's menu under it
//      and Escape closes only the menu. Lock shows a badge on the corner,
//      takes the handles away, refuses a drag, Delete and Enter, dims those
//      rows and says Unlock; ⇧⌘L and undo. ⌘K and / open the palette, which
//      runs by name and gives the focus back; ? opens the sheet with every
//      keyed command; tool letters; a long press by a finger; Shift+1 (a
//      French keyboard's 1) fits the page; another page closes an open menu.
//      In the audit language every word of all three is wrapped.
//   Tb. KEYS FROM ANYWHERE, THE MORE MENU, KEY HINTS. The canvas has the
//      focus once the file opens, so R works before any click; with the focus
//      on <body> a tool letter, Ctrl+D and Enter are the canvas's (Tab stays
//      the browser's); after a click on a chrome button a letter is the
//      canvas's and Enter the button's; a page added from the palette or
//      chosen from the pages menu leaves the focus on the canvas. The More
//      menu is in named sections, ends inside a 500 px window (and an
//      800 x 600 one, whose bar is two rows tall) and scrolls,
//      and its last row is reached by keyboard. Keys are written one way, at
//      the end of a row, Ctrl off a Mac (no name or tooltip says ⌘); a
//      touch-only tablet shows no key hint.
//   U. ARRANGE AND GROUPS. A marquee and the menu's Arrange › Align top line
//      three shapes up on screen in one step; Alt+Shift+X leaves equal gaps;
//      ⌘G draws one box round the group; a click takes the group, a drag
//      moves it whole, a double-click picks a member and the next edits it,
//      Ctrl-click picks one, also out of the group already selected; a copy
//      is a new group; ⇧⌘G and undo; one shape lines up in its frame, and
//      alone has no Arrange; the palette runs Arrange in a grid; the saved
//      file keeps the groups.
//   Ub. THE ARRANGE KEYS, CLEAR OF THE BROWSER'S. Alt+D, H, V and S (the
//      address bar, Firefox's menus) move nothing and are not held back;
//      Alt+Shift+D lines the right sides up on screen; the ? sheet lists
//      Arrange in a grid, Align right and Distribute with Shift+Alt, and no
//      "Tidy".
//   S. QUICK-CONNECT. A selected shape's right arrow, pressed, adds a copy of
//      it 80 px to the right (where hovering outlined it), joined from side to
//      side, selected with its label open, as one undo step that one undo
//      takes back; Ctrl+arrow does the same, and a second copy that way stacks
//      beside the first; a spot another shape is in is skipped. Alt+arrow
//      walks the connections and says so, moving nothing. Pulled onto a shape
//      an arrow only connects; onto empty paper it adds the copy there. A
//      locked shape, a frame and a read-only drawing show no arrows; a finger
//      reaches further than a mouse. On a shape turned a quarter the arrow
//      drawn below adds the copy below, and Ctrl+arrow joins from the side
//      that faces that way. Ctrl+arrow mid-drag adds and records nothing.
//      The copy's label is drawn where the source's is, an Enter pressed on
//      its open label notwithstanding. With nothing selected Alt/Ctrl/Cmd+
//      Left/Right on the canvas or bare page are kept from the browser (its
//      Back), never in a text field. At 390 px a copy past the edge or under
//      the bottom bar is panned into view, label and all, zoom kept; a tap
//      on an arrow leaves the copy's label open.
//   V. PICTURES. A PNG of the page or the selection is its bounds and padding
//      times the scale, drawn on the paper or on nothing. No export or copy
//      carries the drawing unless the dialog's box is ticked, which is off
//      every time; asked for, it is an iTXt chunk before IEND. That picture, chosen from the
//      menu, dropped or pasted (and Copy as SVG's text, pasted), adds its
//      items back as one undo step, connectors glued among themselves. A
//      picture with no drawing, or a cut one, is said so and changes nothing.
//      The dialog's choices stay in the browser. A hostile drawing's picture
//      and SVG make no element; a drawing too wide for a canvas is made
//      smaller. A selection cleared while its picture is drawn does not
//      change what the picture carries. The dialog exports the whole page
//      unless "Selection (n items)" is picked, each time it opens; a PNG or
//      SVG is named as a save names the file (Q3_plan_draft.png). Closed, the
//      dialog gives the focus back to the canvas. No request.
//   W. MERMAID AND AUTO-LAYOUT. A pasted Mermaid flowchart becomes shapes, a frame
//      and glued connectors in sight, on empty paper, as one undo step; its
//      labels are text (markup stays characters and runs nothing); what it
//      could not carry is listed; text that only starts like Mermaid is still
//      a note per line; the dialog refuses another kind of diagram and changes
//      nothing. Shift+L (Auto-layout) lays a messy selection out in layers with
//      nothing overlapping on screen, leaves a locked shape where it was, and
//      is one undo step; so is the menu's left-to-right layout. Pressed again
//      it moves nothing and adds no step; pressed mid-drag it puts the drag
//      back first, so the rest of the drag carries nothing off and it all
//      undoes at once. It is in the More menu with its key, and described as
//      a command (id 'auto-layout', title, keys, run). With nothing selected a
//      flow laid out neatly by hand in a U is left be (no step, said in the
//      toast); a messy chain of 6 snakes into two lines of 3 with the turn's
//      connector facing down, a note joined to nothing stays put, and the
//      result is brought into view: zoomed out when it does not fit, panned to
//      at the same zoom when it does, never zoomed in. A diagram whose frame
//      would have to grow over a note not in it is held (nothing moves, no
//      step, the toast says why); the Mermaid dialog closed with Escape gives
//      focus back to the canvas.
//   AF. MIND MAPS. "New mind map" opens a root to type over; typing, Tab, Tab,
//      Tab, Enter, Enter builds that tree in the model, glued right side to
//      left, nothing overlapping on screen, siblings in order and centred
//      under their parent, the root unmoved, a long label widening its topic.
//      Every new topic (with its layout) and every label is its own undo step,
//      walked back and forward exactly. The "+" past a selected topic adds a
//      child; Shift+Tab goes up; Tab on a topic chosen that way adds a child;
//      Delete takes only the topic. On ordinary shapes Tab still walks and
//      Enter still edits, and a Tab walk through a map visits every topic and
//      adds none. A topic turned on its side keeps its "+" just outside what is
//      drawn, and a sibling added beside it overlaps nothing on screen.
//   Y. FREEHAND INK. A stored stroke draws the outline node draws, byte for
//      byte. P takes the pen: a mouse stroke is one ink item whose box is the
//      stroke's bounds, painted inside it, in one undo step; a tap is a dot;
//      a pen pressed hard is measurably wider than one pressed lightly (the
//      painted path's box, from synthetic pen events with pressure); once a
//      pen is in use a finger pans and never draws; M is the see-through
//      highlighter. A click selects a stroke on its line and
//      not elsewhere in its box. Dragging a corner scales the painted stroke
//      with its box. X erases the strokes it crosses and not a shape, fading
//      them first and taking them in one step; Escape leaves no stroke, and
//      neither does turning the page mid-stroke or mid-erase.
//      Shift+V lassos what it goes round and hands over to Select. The
//      stroke is in the SVG export and the file's still, and a saved file
//      opens with every stroke.
//   Z. PICTURES. A PNG pasted as a clipboard file becomes one picture whose
//      src is the SHA-256 of its bytes, measured on screen at its size; the
//      same bytes pasted again reuse the asset; two files dropped land in a
//      row where they fell, as one step; a 3,000 px photo is kept at 2,048
//      (its decoded size) and the person is told; a hostile SVG is kept as a
//      PNG and nothing in it runs; a file that is not a picture is refused.
//      A resize keeps the proportions and Shift frees them. Shapes → Image…
//      chooses files. The SVG export holds every picture as a data: URL; a
//      copy carries pictures into another drawing, and a forged one brings
//      none. Saved and opened again every picture is drawn and decodes; the
//      save dropped what nothing names, and kept what undo could bring back.
//      Hostile pictures in a file make no image, href, handler or request.
//      A clip brings only the pictures its items show. A picture that lands
//      mid-drag puts the drag back first, so its step holds only the picture;
//      a turned picture's caption is hit where it is drawn; an animated PNG
//      over 1 MB is kept byte for byte, still moving. A paste lands under
//      the pointer after a click on empty paper; with the pointer away and
//      the middle of the view taken, on the nearest free spot in view, the
//      same spot each time (pasted text too), never over the drawing, and
//      with no room in view in the middle, never off screen. A
//      picture's bar offers no fill, and no text without a caption; a fill
//      picked beside a shape does not reach the picture.
//   X. LIVE COLLABORATION, the binding. Dormant: the starter, a saved drawing,
//      a template and a reading copy never dial the relay, a never-shared
//      drawing is written disarmed, and a sealed reading copy has no session.
//      Two tabs of the same built file (BroadcastChannel, no relay): a drag
//      in one is drawn in the other (measured on screen) without becoming an
//      edit there; a drag running while the other tab recolours its shape
//      keeps both, and undo there takes back only the drag; a shape deleted
//      in one tab ends a text edit and a selection on it in the other, and
//      does not come back; a page deleted under a reader moves them to the
//      page now in its place; the two tabs end identical. A label being typed
//      and a drag being made both carry on when the other tab renames or
//      recolours the page shown; two people typing in one label both keep
//      their words; Copy document JSON leaves the room's keys out.
//   Xb. SHARING AND PRESENCE, through the real relay (server/sync-worker's
//      Room, scripts/lib/relay-route.mjs) between browser contexts, as two
//      people on two machines. Share opens a dialog that says the file is the
//      key and connects nothing; Start sharing connects; an invite copy carries
//      an invite, never the owner's key, and joins; a drag crosses and is drawn.
//      A person's pointer and selection ring are drawn where they are on the
//      page (measured on screen), with their name as characters and a colour
//      made from their actor id; nobody on another page is drawn; clicking a
//      face follows them to their page and view, and taking the camera back
//      stops it. A view-only copy opens locked and receives. The relay carries
//      no label, page or name in the clear. Stop sharing is written disarmed.
//      Two browsers count each other as one other person.
//   Xc. YOUR OWN OTHER TAB. A drawing's saved copy opened beside it in the same
//      browser keeps in step with it over BroadcastChannel, never the network,
//      and is you: Share counts no other person and shows no face, its
//      selection and pointer (which do arrive) draw no ring and no cursor, and
//      the people list says "You (another tab)" with nobody to follow.
//
//  AD. TEMPLATES. In German, an empty page offers the gallery; it is chosen
//      from by keyboard alone (arrows, a letter, Enter), and the retrospective
//      lands on that page in German, as one undo step, with the camera fitted
//      to it (measured on screen) and the keys back on the canvas. From the
//      More menu on a page with a drawing, a template gets a page of its own
//      and the drawing is left alone. Escape inserts nothing; asked twice at
//      once, it opens once. Nothing is asked
//      of the network. The shell's size is printed (DRAW_BASE_SHELL names a
//      base build to print the difference against), never asserted.
//  AB. EXCALIDRAW. A .excalidraw file chosen from the menu adds a page in one
//      undo step and leaves the open page alone; bound text is its box's
//      label, as text; the arrow is glued at both ends and, measured on
//      screen, runs between the shapes it joins; what was lost is listed as
//      text, and closing the list gives the keyboard back to the canvas. A
//      library lands on the open page, side by side and selected. Excalidraw's
//      clipboard JSON pasted here is shapes in the middle of the view, glued,
//      one undo; a paste that lost only its look says so in a word. An arrow
//      bound in Excalidraw's 'orbit' mode around a box's middle runs, measured
//      on screen, between the boxes and not from inside them. Damaged
//      input changes nothing. No address in any of it is asked for.
//
//  AC. FIND AND THE MINIMAP. Ctrl+F on the canvas (and only there) opens a
//      labelled find bar; "cafe" finds "Café" and "CAFE" on both pages in
//      reading order, with "n of m" in a live region; Enter, Shift+Enter and
//      the arrows step across pages, switching the page and selecting each
//      match, which is then wholly on screen (getBoundingClientRect) at a zoom
//      from 0.8 to 1.5. Escape gives the canvas the focus back with the match
//      selected; no undo step, no revision, the same document. A click on the
//      minimap centres that page point (the camera, from the model); the
//      viewport rectangle in the map's own pixels follows a pan; dragging it
//      and the wheel move the camera. Alt+Shift+M hides it, the browser keeps
//      that (never the file), every window starts without it (at 1024 px it
//      covers none of the welcome drawing) until the toggle shows it, in the
//      dark theme it is the app's dark chrome, a kind it does not know or an
//      unfilled shape is a faint outline (never a solid bar), and a url() colour
//      in the drawing reaches no style and asks the network for nothing. A
//      match the minimap floats over is brought out from under it, and Enter
//      or an arrow while an input method composes does not step.
//
//  AG. COMMENTS. On a selected shape by Alt+Shift+C, the pin's point is 4 px off
//      the shape's top right corner, measured, 26 px at any zoom, and follows
//      the shape; without a name nothing posts. A reply is listed and is one
//      undo step (Escape gives the keys back to the canvas first). Resolve
//      takes the pin off the canvas and out of Unresolved; Resolved lists it
//      and Reopen brings it back. The tool puts a comment on a clicked point
//      and selects nothing. A deleted shape's thread stays where the shape
//      last was. Shift+C while a label is being written is a capital C.
//      Escape in the middle of a drag puts the pin back with the shape. A
//      connector glued at both ends is commented at its label point, and its
//      thread stays there once it is deleted (never thrown to 0,0). Off-screen pins are not in the DOM, and a panel row brings
//      one into view. No comment is in the SVG export or anywhere in the saved
//      file but its data, none shows in present mode, and saving and opening
//      again keeps every thread. Hostile text and names from a file make no
//      element, link or handler. A reading copy offers nothing to change. No
//      request, no page error. (Chromium only.)
//   AK. WORKSHOP TOOLS. Shift+D asks for the dots and starts a vote; three
//      real clicks across two notes are three dots, stored per voter, shown
//      as badges (their DOM text, measured into each note's top right
//      corner), one undo step each, selecting nothing; the fourth is refused
//      in words and changes nothing; Shift-click takes one back. Escape ends
//      the vote with the ranking (a colleague's dots counted, ties sharing a
//      rank in reading order); a row shows its note. An SVG export has the
//      dots only when asked. Clear votes is one undo step. The timer, on
//      Playwright's paused clock: the presets, a custom time refused and
//      accepted, the countdown, a pause, the end on time (not a tenth of a
//      second early) with the pill, the assertive announcement and one
//      chime; nothing of it in the file. Cluster by colour from the menu:
//      seven notes in three colours land side by side with no overlap, clear
//      of a shape in the way, framed and named, in one undo step. Every
//      dialog and bar gives the canvas back the focus; no request is made.
//      While voting, a drag that starts on a note pans and a pinch over a
//      note zooms (real touches), neither casting a dot; a tap is a dot. A
//      dot touches only the voter's own entry: a newer build's entries on
//      the note are kept byte for byte through a vote, a take-back, a save
//      and a reopen. Turned notes, clustered, do not overlap on screen.
//
//  AL. CONNECTING BY KEYBOARD, AND HEARING THE STRUCTURE. With no mouse at
//      all: Tab selects a shape, Shift+C starts a connect cursor (candidates
//      outlined, a chip naming the one it is on, beside it on screen), arrows
//      move it by direction, Enter makes a glued elbow connector in one undo
//      step and selects where it went, so A→B→C is built by keys; Shift+Enter
//      connects the other way; Escape cancels cleanly and Delete in the mode
//      deletes nothing; Ctrl+Z ends the mode and undoes. Each action says one
//      exact sentence in the live region; `I` says a shape's ins and outs and
//      a connector's ends and label; the outline says "connected from". A held
//      Enter or Escape acts once; a target deleted under the cursor is
//      replaced aloud, so Enter connects to the shape last named.
//   AM. CHANGE SHAPE. A right-click on a rectangle offers Change shape (the
//      picker, then a submenu per group, each kind with its outline drawn);
//      Flowchart › Decision makes it a decision in one undo step, keeping its
//      text, fill, box and an unknown key, and it is drawn as a diamond (a
//      corner of its box is outside the outline). The side-pinned connector
//      is still glued by its side and drawn to the diamond's left vertex; the
//      one that rides the outline starts on the diamond's edge, measured from
//      the drawn path. One undo gives the rectangle and its line back. The
//      palette's Change shape… opens the picker on screen with its field
//      focused and the kind in force marked; typing finds, Enter picks, the
//      arrows walk, Escape changes nothing, and each gives the focus back to
//      the canvas. A locked shape and a frame in the selection are left, and
//      a note says so; a frame's menu has no Change shape; a read-only file
//      offers none and its commands refuse. A window made smaller (a phone's
//      keyboard) keeps the picker open and on screen, and it still picks.
//      Text on a shape without words leaves it a rectangle (never an
//      invisible box), with no undo step, and a note says so.
//  AN. DRAG OUT TO CREATE. An arrow pulled onto empty paper opens a kind
//      picker centred under the drop point (measured), the source's kind
//      first and focused, nothing added or recorded while it is open, the
//      focused kind's outline at the point and the connector to its near
//      side. An arrow
//      key moves to Decision (its outline takes a decision's size), Enter
//      adds a decision there, of its own size, on the grid, glued from the
//      arrow's side, selected with its label open, as one step one undo takes
//      back. Escape, Ctrl+Z and a press elsewhere cancel with no change and
//      the canvas focused; with it open Ctrl+V and Ctrl+X leave the drawing
//      alone and Alt/Ctrl+Left/Right are not the browser's Back; a plain
//      press on an arrow still copies at once. A digit chooses; the choices come back first after a reload, kept in
//      this browser and never in the drawing or its file. A kind this build
//      does not know is offered as "this shape" and none of its name reaches
//      the picker. At 390 px it stays on screen above the bottom bar with
//      44 px buttons, and a tap chooses.
//
// BENTO_BROWSER=webkit runs sections J, N, O and P in WebKit, and DRAW_SECTIONS=JL only
// those sections, by hand (two-letter sections after a comma: DRAW_SECTIONS=,AD).
// Both say what they did not run.
//  AA. PRESENTING. F5 shows the frames in reading order, not storage order,
//      each centred and fitted with padding, its title on screen, the chrome
//      gone and the canvas filling the screen; the camera travels there, and
//      cuts with reduced motion or across pages; with no animation frames (a
//      hidden tab) it still arrives. Every way to move (arrows, Space, Page
//      keys, Backspace, Home, End, a number and Enter, a click, a swipe at
//      360 px) goes where it should. Nothing edits the drawing: a drag, a
//      double-click, typing, Delete, undo, select all, duplicate, a tool key
//      or a paste leave it and its undo depth as they were. The laser dot is
//      at the pointer in screen space, a click with it on points instead of
//      going on, and it is in neither the drawing nor the saved file. Escape
//      puts back the camera, page and selection exactly. A page without
//      frames is one step, whole; F5 on another page starts at that page's
//      first step; Shift+F5 starts at the frame in view;
//      Ctrl+Enter starts and ends it; F5 in the middle of a drag puts the
//      drag back and the rest of it moves nothing; an empty drawing says why
//      it is not presented. No request, no page error. (Chromium only.)
// those sections, by hand (a list with a comma, DRAW_SECTIONS=AA,J, picks by
// whole name). Both say what they did not run.
//  AE. STYLE PRESETS. With a shape tool in hand and nothing selected, the bar
//      offers the new shapes' style; XL chosen there gives the next shape the
//      XL line and label (model), and is kept by this browser. A hatched fill
//      is a <pattern> the shape's own node holds and its fill names, and it
//      survives a save and a reopen. The Sketch look put on a selection of two
//      is one undo step. A sketched, unfilled shape is hit on its CLEAN
//      outline and not through its middle. "No fill" from the colour swatches
//      empties a semi-transparent shape (drawn, shown and hit as hollow), and
//      a size on free text keeps the line its owner gave it. Nothing asks the
//      network.
// those sections, by hand (a two-letter section, such as AE, runs when its
// letters are named together). Both say what they did not run.
//  AH. DRAW.IO EXPORT. "Export for draw.io" in the More menu downloads one
//      .drawio file that this browser's strict XML parser reads, with a
//      <diagram> per page and every label of the drawing as a plain-text
//      value (html=0), hostile ones included; nothing in it ran or was asked
//      for. It is what bento.exportDrawio() gives, and imported back through
//      the menu it adds the same pages, kinds, labels and glue in one undo step.
//  AI. VISIO IMPORT. A .vsdx chosen from "Import from Visio…" in the More menu
//      adds its pages in one undo step and leaves the open page alone: kinds,
//      words, boxes in proportion and glued connectors, drawn. What was lost
//      is listed as text (a hostile master name included); markup in it makes
//      no element and runs nothing. Escape closes that list and the keyboard is
//      on the canvas again. A damaged file and an old binary .vsd are
//      refused in words and change nothing. Nothing is asked of the network.
// those sections, by hand (two-letter sections after a comma: DRAW_SECTIONS=,AD). Both say what they did not run.
//   AJ. SHAPE LIBRARY. Alt+Shift+L keeps the selection (with the connector
//      between its shapes) under a typed name in this drawing's library; it
//      appears in the panel with a drawn thumbnail, and a name made of markup
//      is shown as its characters. A click inserts copies with fresh ids and
//      their connector glued to them, selected, on a free spot in view clear
//      of the panel, as one undo step; a drag onto the canvas inserts them
//      centred where they are dropped (both measured on screen). The drawing's
//      library is in the saved file and comes back with it; one action moves
//      an item to My library, which survives a reload and is never in a file.
//      Alt+L opens it on its search, Escape gives the canvas back, a deleted
//      item can be taken back, and a rename (by Tab or Enter) keeps the
//      keyboard in the tile. A hostile library in a file is cleaned, drawn
//      as text and asks for nothing. At 390 px it is a sheet with 44 px
//      targets, and a tap inserts and gets out of the way.
// those sections, by hand (a list with a comma picks by whole name: DRAW_SECTIONS=AJ,). Both say what they did not run.
// those sections, by hand (two-letter sections after a comma: DRAW_SECTIONS=,AL).
//
// Mutations, each run and judged by exit code:
//   A. make Canvas.endAt return the free point where it now returns
//      `{ el: s.id, ... }` -> A goes red.
//   B. in svg.ts, write a label line into its tspan without esc() -> B goes
//      red (an img, a b and a script element appear).
//   C. drop the 'nudge' key from Canvas.nudge's store.change -> C goes red.
//   D. drop `store.openPage(id)` after "Add a page" in main.ts -> D goes red.
//   E. make Canvas.cull() query `grow(v, 1e9)` instead of the view -> E goes
//      red (7,000 of 7,000 mounted).
//   F. drop `setEncryptionPassword(a.value)` from the Set password handler in
//      main.ts -> F goes red.
//   G. in main.ts open(), start the starter for every parse failure
//      (`if (parsed.err)`) -> G goes red.
//   H. remove the title and aria-label from main.ts swatches() -> H goes red.
//   I. in main.ts lostDialog, write the line with innerHTML -> I goes red (an
//      img element). In importDrawio, push the pages without store.changeDoc
//      -> I goes red (the import cannot be undone). In io/drawio.ts: enqueue
//      all of `bytes` at once, or charge the budget after the loop -> I goes
//      red (fed whole; more than 72 MB came out). Return the value itself from
//      colorOf -> I goes red (an address reaches the page).
//      (Making svg.ts esc() return its argument is caught by the label
//      section before I is reached.)
//   J. each of these in canvas.ts turns J red: commit in onMove while turning;
//      skip the commit of a waypoint drag; do not put a turn or a waypoint
//      back in cancelDrag; resize in page coordinates, or keep the stored
//      corner, for a turned shape; give a finger the mouse's reach; place on
//      press; start a pinch without cancelDrag; leave out the point between
//      the fingers; turn frames; let Delete take the connector; give each
//      arrow press its own step.
//   K. do not run `spoken` in main.ts speak(), or drop its canvas.relabel(),
//      or forget the choice; call applyDirection() and set another lang
//      before capturePristine(); pass a button's tip as plain English.
//      Each turns K red.
//   J, the buttons: drop canvas.root.focus() from either one's action, give
//      either an empty name, or offer the turn button for a frame -> J goes red.
//   L. (Kernel mutants run in a scratch copy of the tree, never here.) In
//      save.ts: allow a still in an encrypted file; never remove the old one;
//      put a space between the still and its script. In preview.ts: add a
//      link or an onclick, or lift the budget. Each turns L red.
//   M. show the English without t() for: a toast in importRefused(), the
//      password dialog's hint, the empty outline, or the password screen's
//      wrong-password message -> M goes red.
//   N. start with fit(); keep the starting view; leave the corner empty when
//      nothing is in it; put the 76 px for the bottom bar back to 16; use the
//      native dropdown (WebKit only); drop the focus in paintProps; remove
//      the 44 px rule; show the page tabs on a phone -> N goes red.
//   O. do not search the English names in the shapes menu;
//      ignore Enter while a shape is in hand; leave a new kind out of
//      kinds.ts -> O goes red.
//   P. in canvas.ts: do not wake the lines near a moved shape, pass router 1,
//      or leave the dots upright; in store.ts: skip frozenBy in replaceDoc or
//      in the constructor; in autosave.ts: ignore its answer -> P goes red.
//   T. red on base: the build before commands.ts has no menu, palette, sheet
//      or lock badge, so every row but the pan goes red there. In
//      commands.ts matches(), make Shift count for a digit -> T goes red (the
//      French 1). In menus.ts, drop the 'view' listener that closes a menu
//      made for another page -> T goes red.
//   Tb. red on base (the build before the fix pass: 15 of its rows fail).
//      In menus.ts, return false at the top of forward() -> Tb goes red (the
//      body and button rows); drop focusBack() at the end of main.ts mount()
//      -> Tb goes red (the first row); take `bkm-scroll` out of the
//      More menu's menuClass -> Tb goes red (the 500 px row); drop the
//      --bkm-max-height measured from the button in moremenu.ts fill -> Tb
//      goes red (the 800 x 600 row, where the bar wraps onto two rows).
//   U. red on base: the build before arrange.ts has no Arrange, no groups and
//      no group box, so its rows go red there. In canvas.ts onDown, drop the
//      branch that lets Ctrl-click pick a member of the selected group -> U
//      goes red.
//   Ub. red on base: the build before the fix pass aligns on Alt+D and holds
//      it back, and its sheet says Tidy into a grid, so its rows fail. Give
//      align-right its Alt+D back in commands.ts -> Ub goes red.
//   S. in canvas.ts: draw plain dots where quickable() holds; wrap the copy
//      and its connector in two store changes; skip editText after quickAdd;
//      drop the Alt+arrow binding; skip the quickable() test in quickAdd;
//      give a finger the mouse's reach for them; pass the handle's own side
//      as the page direction (no turnSide); drop the `this.drag` test in
//      quickAdd; drop the empty-label Enter guard in quickAdd, or call
//      reveal() in place of showQuick(); preventDefault only when quickAdd or
//      walkToward act; drop the Alt/Cmd+Left/Right line in main.ts's window
//      keydown; drop the touch mousedown guard in onUp. In quick.ts: drop
//      the sibling stacking or the isFree check, or glue from the page
//      direction (no sideFacingDir) -> S goes red.
//   V. in exportimage.ts: skip pngWithScene in png(), draw the paper when
//      asked for transparent, ignore `selectionOnly`, take the scene
//      after the picture is drawn rather than before, start the dialog on the
//      selection when there is one, name the file from the bare title, or
//      drop the dialog's onClose focus, make `embed` default to true in svg()
//      or png(), or remember it; in main.ts: drop the
//      drop or paste handling of picture files, or paste SVG text as notes
//      -> V goes red. In io/embed.ts: write the JSON into <metadata> without
//      esc() -> V goes red (and test-draw-embed.ts).
//   W. in main.ts, paste without the looksLikeMermaid branch; in autolayout.ts,
//      push each imported item in its own store.change, or place it at the
//      middle of the view without freeSpot, or (integration: Shift+L is a listed
//      command) leave layoutCmd out of wireCommands' extra in main.ts, or apply a layout outside store.change -> W goes red. In
//      autolayout.ts autoLayout(), drop canvas.cancelDrag(), or in tidy.ts set
//      SETTLE to 0 -> W goes red (carried off by the drag; moved on a second
//      press). In tidy.ts, drop the `neat` skip, or make arrangeGroup never
//      snake; in autolayout.ts, drop the fit, or fit with the default zoom cap
//      -> W goes red (the U moved; one row of 6; out of view; zoomed in).
//      In tidy.ts, drop the `held` check, or in autolayout.ts the onClose of
//      the Mermaid dialog -> W goes red (the framed diagram moved and the
//      frame took the note in; focus left on the page body).
//      (The layout's corner, the 'auto' re-check and an end's unknown keys
//      are held by test-draw-layout.ts section 7.)
//   AF. in mindmap-ui.ts: never honour `walked` (a walk through a map adds
//      topics); in mindmap.ts add(): skip layoutMap (generations and sibling
//      order wrong on screen), or skip it there and lay out in a second
//      store.change from grow() (fourteen steps, not twelve); in canvas.ts:
//      drop the onLabel call (the long label does not widen); in main.ts: fit
//      the label in a change of its own (seventeen steps) -> AF goes red. In
//      mindmap.ts layoutMap or mindmap-ui.ts sync, use the upright w and h
//      in place of shapeBounds (the turned topic overlaps its sibling, or
//      its "+" sits on it) -> AF goes red.
//      (Tree geometry, determinism and the non-tree and locked cases are held
//      by test-draw-mindmap.ts.)
//   Y. in canvas.ts hitShape, drop the ink branch (a click anywhere in the
//      box selects); in inktools.ts, commit each erased stroke in its own
//      change, take every shape in the lasso's bounds, or let a finger draw
//      while a pen is in use; in ink.ts, make radiusAt ignore pressure, or
//      fit points with a scale of 1; in canvas.ts rebuild, drop the
//      ink.cancel() (a stroke begun on one page lands on the next) -> Y goes red.
//   Z. each of these turns Z red: in imagein.ts, keep the picture at its own
//      size (no downscale); key it by a random value instead of its hash;
//      keep the SVG markup instead of the PNG drawn from it. In canvas.ts,
//      drop the lockAspect call. In main.ts, take the clip's assets without
//      adoptAssets' hash check; skip withoutUnusedPictures in file(). In svg.ts,
//      write the href without safeImageHref; adopt every asset of a clip
//      (no `wanted`); leave out the `settle` (canvas.cancelDrag) passed to
//      insertImages. In canvas.ts, index a picture's caption below it,
//      unturned; forget the pointer (placeFor), skip freeSpot, or let it
//      pick a spot outside the view. In
//      imagein.ts, re-encode a moving picture over 1 MB. In main.ts, offer
//      Fill or the text buttons for a picture alone.
//   X. in canvas.ts onRemote, skip folding a remote change into a running
//      move's starting point -> X goes red (the colour is lost). Rebuild
//      without keeping the editor and the drag, or write the label back
//      whole in closeEditor (no rebaseText), or copy store.doc whole in
//      main.ts Copy document JSON -> X goes red.
//   Xb. in presence.ts, take `p.color` from the frame, write a name with
//      innerHTML, or draw people on every page -> Xb goes red.
//   Xc. in collab.ts, do not pass `mine` to people(), or count `all` in the
//      badge; in presence.ts, keep `p.self` in `here` -> Xc goes red. Make
//      tabs.ts OwnTabs.has() answer true for everybody -> Xb goes red.
//   AB. in excalidraw-ui.ts: push the page or the items without the store's
//      change -> AB goes red (one undo does not take it back); drop the
//      canvas.root.focus() before the list opens -> AB goes red; in main.ts,
//      skip excalidraw.paste -> AB goes red (sticky notes, not shapes); in
//      io/excalidraw.ts, pin an end at every fixedPoint -> AB goes red (the
//      line starts in the middle of its box).
//  AA. in present.ts: do not stop a key in onKey (undo reaches the store);
//      leave out setCamera(saved.cam) in exit(); drop the timer that settles a
//      move; ignore prefers-reduced-motion; draw the laser dot inside the
//      canvas's world; leave out cancelDrag() in start(); in presentplan.ts
//      sort frames by storage order or drop
//      TITLE_ROOM; in main.ts start F5 at step 0 instead of 'page' -> AA goes
//      red. (The two in presentplan.ts also turn scripts/test-draw-present.ts
//      red, as does making stepOfPage return 0.)
//   AC. in findbar.ts go(): leave out store.openPage, or close() without
//      canvas.root.focus(); in navigate.ts fold(): no normalize('NFKD'); in
//      minimap.ts lookAt(): centre on p without the half view; in main.ts:
//      drop minimap?.camera() from onCamera, or take Ctrl+F wherever the
//      focus is; remember the minimap with lsSetJson left out; in main.ts
//      drop `covers` from createFind; in findbar.ts drop the isComposing
//      guard; in minimap.ts start shown on a wide window, paint PAPER rather
//      than the --map-paper variable, or fill every shape with mapFill
//      -> AC goes red.
//   AE. drop `this.decorate?.(s)` from Canvas.place, keep the props bar hidden
//      with nothing selected, write the hatch without its <pattern>, restyle
//      each item in its own store.change, or hit-test by `look.fill` again
//      -> AE goes red. In svg.ts paint a semi fill with no colour in the
//      shapes' grey, or in presets.ts applySize delete `sw` on a lineless
//      kind -> AE goes red.
//  AG. in commentsui.ts: write a comment's words with innerHTML; drop
//      PIN_GAP from the pin's place; let the comment tool's click through to
//      the canvas (no stopImmediatePropagation); stop culling pins; close
//      without giving focus back; show resolved pins under Unresolved; drop
//      the text-entry guard in onKey; stop repainting on pointerup/keyup;
//      write a connector's draft at itemPoint (0,0 for glued ends). In
//      store.ts: drop the settle in change(). Each turns AG red.
//  AH. leave the "Export for draw.io" item out of main.ts's More menu; write a
//      label in io/drawio-out.ts without xmlAttr(); write html=1; drop the
//      source/target of a glued end -> AH goes red.
//  AI. leave "Import from Visio…" out of main.ts's More menu; push the pages
//      without store.changeDoc; write a lost line with innerHTML; drop the
//      Connects pass in io/vsdx.ts; drop lostDialog's onClose -> AI goes red.
//   AJ. in libpanel.ts: insert without store.change (push and announce) ->
//      AJ goes red (no undo step); drop the preventDefault from the canvas's
//      dragover -> AJ goes red (nothing is dropped); repaint the grid on a
//      rename, or blur the name on Enter -> AJ goes red (the keyboard is
//      dropped). On origin/main (no
//      library) its first row is red and the rest is not run.
//   AK. in workshopui.ts: drop the dotsUsed check in vote() and the budget
//      check in workshop.ts castVote (the fourth dot lands); select the note
//      on a vote click; clear with one store.change per item; drop the
//      assertive announcement in tick(); in workshop.ts planClusters, ignore
//      the obstacles; in canvas.ts draw(), leave out `votes: true` (no
//      badges); in canvas.ts exportSvg, pass `votes: true`; in workshopui.ts
//      cast the dot on pointerdown (or ignore the travel or a second
//      finger); in workshop.ts write the voter's map back cleaned (writeOwn
//      -> votesOf); lay clusters out by s.w/s.h instead of shapeBounds -> AK
//  AL. in canvas.ts: drop the Shift+C line from onKey; push the connector
//      in two store.change calls (two undo steps); leave out `this.hush`
//      (the selection's words replace "Connected A to B"); let a key the
//      mode does not know fall through (Delete removes the source); select
//      the new connector instead of where it went; stop ending the mode on
//      focusout; hide fromPhrase from the outline in main.ts; drop
//      `linkHeld` (a held Enter opens the label editor); move the cursor off a
//      deleted target without saying so -> AL goes red.
//      (keylink.ts's ordering rules are held by scripts/test-draw-keylink.ts.)
//   AM. red on base: the build before swap.ts has no Change shape, so 14 of
//      its rows go red there. In menus.ts rowsOf,
//      drop `icon` -> AM goes red (the outlines). In kindpicker.ts close(),
//      do not give the focus back to `home` -> AM goes red (Escape). In swap.ts
//      changeKind, change a locked shape too -> AM goes red (and so does
//      test-draw-swap.ts).
//      In kindpicker.ts, close on resize again -> AM goes red (the smaller
//      window). In swap.ts, make blankForKind false -> AM goes red (Text) and
//      so does test-draw-swap.ts.
//  AN. in canvas.ts: do not open the picker in onUp (the old instant copy);
//      put the shape and the connector in two store changes; leave the ghost
//      set in closeDrop; skip rememberKind in pickDrop; in droppicker.ts:
//      do not clamp in place(); write the unknown kind into data-kind; do
//      not stop the keys at the picker (an arrow key also nudges the source);
//      drop the cut/paste and Alt/Ctrl+Left/Right preventDefault line in
//      DropPicker.onKey (a paste lands under the open picker) -> AN goes red.
//  AR. in format.ts paint(), do not wait for `typing`; or in textField, take
//      the value without asking isConnected and stillFor -> AR goes red.
//  AS. in canvas.ts onRemote, rebuild on `c.look` -> AS goes red.
//  AT. in canvas.ts editText, do not send on beforeinput (two places are then
//      one run); or in takeLabel, always use rebaseText -> AT goes red.
//  AU. return at once from canvas.ts keepWords -> AU goes red.
//  AV. in store.ts travel, always delete what the step made -> AV goes red,
//      and so does test-draw-sync.ts.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { GOLDEN } from './lib/draw-golden.mjs'
import { flowchart, shape, vsdx } from './lib/draw-vsdx-fixture.mjs'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { constants, crc32, deflateRawSync, deflateSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
const ENGINE = process.env.BENTO_BROWSER || 'chromium'
const WEBKIT = ENGINE === 'webkit'
const ONLY = process.env.DRAW_SECTIONS || '' // e.g. JL: for a short run by hand
const engine = (await import(process.env.PLAYWRIGHT_MODULE || 'playwright'))[ENGINE]

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`); return !!c }
const SHELL_URL = process.env.DRAW_SHELL || new URL('../draw/dist-single/Bento_Draw.bento.html', import.meta.url).href
const GATE = fileURLToPath(new URL('./shell-gate.mjs', import.meta.url))

function gate(file) {
  try { execFileSync(process.execPath, [GATE, file], { stdio: 'pipe' }); return { code: 0, out: '' } } catch (e) {
    return { code: e.status ?? -1, out: String(e.stderr || e.stdout || e.message).trim().slice(0, 300) }
  }
}

const dir = mkdtempSync(join(tmpdir(), 'bento-draw-'))
const browser = await engine.launch({ executablePath: WEBKIT ? undefined : process.env.CHROME_PATH, headless: true })

/** A fresh browser profile on `url`: nothing reaches the network, and what
 *  tried to is kept. Waits for the app to say how the open went. */
async function fresh(url = SHELL_URL) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const requests = [], errors = []
  await ctx.route(/^https?:/, (r) => r.abort())
  await ctx.routeWebSocket(/.*/, (ws) => { requests.push(`socket ${ws.url()}`); ws.close() })
  ctx.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) requests.push(r.url()) })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await p.waitForFunction(() => window.bento?.doc || window.bento?.refused || window.bento?.locked, null, { timeout: 15000 })
  await frames(p)
  return { ctx, p, requests, errors }
}

const frames = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
const rectOf = (p, id) => p.evaluate((id) => {
  const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)
  if (!n) return null
  const r = n.getBoundingClientRect()
  return { x: r.x, y: r.y, w: r.width, h: r.height }
}, id)
/** A page point in viewport pixels, from the model and the camera. */
const toClient = (p, pt) => p.evaluate((pt) => {
  const c = window.bento.canvas
  const r = c.root.getBoundingClientRect()
  const s = c.toScreen(pt)
  return { x: r.left + s.x, y: r.top + s.y }
}, pt)
/** The middle of a shape, and the dot outside one of its sides, in viewport pixels. */
const midOf = (p, id) => p.evaluate((id) => {
  const c = window.bento.canvas
  const s = window.bento.store.page.shapes.find((x) => x.id === id)
  const r = c.root.getBoundingClientRect()
  const m = c.toScreen({ x: s.x + s.w / 2, y: s.y + s.h / 2 })
  const l = c.toScreen({ x: s.x, y: s.y + s.h / 2 })
  return { x: r.left + m.x, y: r.top + m.y, leftDot: { x: r.left + l.x - 16, y: r.top + l.y } }
}, id)
const items = (p) => p.evaluate(() => JSON.parse(JSON.stringify(window.bento.store.page.shapes)))
const item = async (p, id) => (await items(p)).find((x) => x.id === id)
const drag = async (p, from, to, steps = 6) => {
  await p.mouse.move(from.x, from.y)
  await p.mouse.down()
  for (let i = 1; i <= steps; i++) await p.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps)
  await p.mouse.up()
  await frames(p)
}
/** Two tabs of one saved file, in step over BroadcastChannel (never the
 *  network), and what the two-person sections (AR to AV) do with them. B works
 *  with a real mouse and keyboard; what A does arrives in B through the real
 *  session. A acts through the store, because a browser slows the mouse of a
 *  tab that is not in front. */
function twoPeople() {
  const errors = [], outside = []
  let made = 0
  const world = async (shapes) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    await ctx.route(/^https?:/, (r) => { outside.push(r.request().url()); return r.abort() })
    await ctx.routeWebSocket(/.*/, (ws) => { outside.push(ws.url()); ws.close() })
    const p0 = await ctx.newPage()
    await p0.goto(SHELL_URL)
    await p0.waitForFunction(() => !!window.bento?.store?.doc.collab?.key)
    await p0.evaluate((s) => {
      const d = JSON.parse(window.bento.serialize())
      d.pages = [{ id: 'p1', name: 'One', shapes: s }, { id: 'p2', name: 'Two', shapes: [{ id: 'z', kind: 'rect', x: 40, y: 40, w: 80, h: 80, text: 'other' }] }]
      window.bento.loadDoc(JSON.stringify(d))
    }, shapes ?? [{ id: 'b1', kind: 'rect', x: 40, y: 40, w: 200, h: 120, text: 'one two six' }, { id: 'b2', kind: 'rect', x: 40, y: 240, w: 160, h: 80, text: 'two' }, { id: 'a1', kind: 'rect', x: 320, y: 40, w: 160, h: 80 }, { id: 'n', kind: 'rect', x: 560, y: 40, w: 120, h: 80, text: 'n' }])
    const file = join(dir, `two-${++made}.bento.html`)
    writeFileSync(file, await p0.evaluate(() => window.bento.file()))
    await p0.close()
    const tab = async () => {
      const pg = await ctx.newPage()
      pg.on('pageerror', (e) => errors.push(e.message))
      pg.on('console', (m) => { if (m.type() === 'error' && /a view failed/.test(m.text())) errors.push(m.text()) })
      await pg.goto(pathToFileURL(file).href)
      await pg.waitForFunction(() => !!window.bento?.sync)
      return pg
    }
    const A = await tab(), B = await tab()
    for (const pg of [A, B]) await pg.waitForFunction(() => window.bento.sync.peers().length === 1)
    await B.bringToFront()
    await B.waitForTimeout(150)
    for (const pg of [A, B]) await pg.evaluate(() => window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }))
    return { ctx, A, B }
  }
  /** what the drawing says, whatever order a shape's keys are in */
  const stateOf = (pg) => pg.evaluate(() => JSON.stringify(window.bento.store.doc.pages.map((g) => ({ n: g.name, bg: g.bg, s: g.shapes.map((s) => Object.fromEntries(Object.entries(s).sort())) }))))
  const same = async ({ A, B }) => {
    for (let i = 0; i < 40; i++) { if (await stateOf(A) === await stateOf(B)) return true; await B.waitForTimeout(50) }
    return false
  }
  /** A does something, and B has it. `fn` runs on A's page `g`, one undo step. */
  const byA = async (w, fn, arg) => {
    await w.A.evaluate(([src, arg]) => { const st = window.bento.store; const f = (0, eval)(`(${src})`); st.change(() => f(st.page, arg)) }, [fn.toString(), arg])
    await settle(w)
  }
  const docByA = async (w, fn) => { await w.A.evaluate((src) => { const st = window.bento.store; const f = (0, eval)(`(${src})`); st.changeDoc(() => f(st.doc)) }, fn.toString()); await settle(w) }
  // long enough for A's change to be sent (90 ms) and drawn here
  const settle = async ({ B }) => { await B.waitForTimeout(170); await frames(B) }
  const moveOther = (w, i = 1) => byA(w, (g, i) => { g.shapes.find((s) => s.id === 'a1').x = 320 + i * 8 }, i)
  const shapeOf = (pg, id, page = 0) => pg.evaluate(([id, page]) => JSON.parse(JSON.stringify(window.bento.store.doc.pages[page].shapes.find((s) => s.id === id) ?? null)), [id, page])
  const depthOf = (pg) => pg.evaluate(() => window.bento.store.undoDepth)
  const toastOf = (pg) => pg.evaluate(() => { const n = document.querySelector('.d-toast'); return n && !n.hidden ? n.textContent : '' })
  const field = (B, name) => B.locator('.d-format').getByRole('textbox', { name, exact: true })
  const editing = (B) => B.evaluate(() => { const n = document.querySelector('.d-edit'); return n && document.activeElement === n ? { v: n.value, at: n.selectionStart } : null })
  const openLabel = async (B, id) => { const m = await midOf(B, id); await B.mouse.dblclick(m.x, m.y); await frames(B) }
  const pressOn = async (B, k) => { await B.evaluate(() => window.bento.canvas.root.focus()); await B.keyboard.press(k) }
  const compose = async (B, words, between = async () => {}) => {
    const c = await B.context().newCDPSession(B)
    for (const w of words) {
      for (let k = 1; k <= w.length; k++) {
        await c.send('Input.imeSetComposition', { text: w.slice(0, k), selectionStart: k, selectionEnd: k })
        if (k === 2) await between()
      }
      await c.send('Input.insertText', { text: w })
    }
  }
  const quiet = () => ok(outside.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([outside, errors])})`)
  return { errors, quiet, world, stateOf, same, byA, docByA, settle, moveOther, shapeOf, depthOf, toastOf, field, editing, openLabel, pressOn, compose }
}

/** An animated PNG of noise, `frames` frames of w x h: it does not compress, and only an acTL chunk says it moves. */
function apngOf(w, h, frames) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0)
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const actl = Buffer.alloc(8); actl.writeUInt32BE(frames, 0)
  let seq = 0, x = 2463534242
  const fctl = () => { const b = Buffer.alloc(26); b.writeUInt32BE(seq++, 0); b.writeUInt32BE(w, 4); b.writeUInt32BE(h, 8); b.writeUInt16BE(1, 20); b.writeUInt16BE(4, 22); return b }
  const pixels = () => { const raw = Buffer.alloc((w * 3 + 1) * h); for (let i = 0; i < raw.length; i++) { if (i % (w * 3 + 1) === 0) continue; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; raw[i] = x & 255 } return deflateSync(raw) }
  const out = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('acTL', actl), chunk('fcTL', fctl()), chunk('IDAT', pixels())]
  for (let f = 1; f < frames; f++) { out.push(chunk('fcTL', fctl())); const s = Buffer.alloc(4); s.writeUInt32BE(seq++); out.push(chunk('fdAT', Buffer.concat([s, pixels()]))) }
  out.push(chunk('IEND', Buffer.alloc(0)))
  return Buffer.concat(out)
}
const blockOf = (html) => /<script type="application\/bento\+json" id="bento-doc">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? null
/** Start a section; false when this engine does not run it, which is said. */
const near = (a, b, by = 1.5) => Math.abs(a - b) <= by
const section = (name) => {
  // one letter, or two after Z: DRAW_SECTIONS=JL,AD runs J, L and AD
  const key = name.slice(0, name.indexOf('.'))
  const [singles = '', ...doubles] = ONLY.split(',')
  const runs = (ONLY ? (key.length === 1 ? singles.includes(key) : doubles.includes(key)) : true) && (!WEBKIT || 'JNOP'.includes(key))
  console.log(`\n${name}${runs ? '' : `  NOT RUN (${WEBKIT ? 'webkit runs only J, N, O and P' : `DRAW_SECTIONS=${ONLY}`})`}`)
  return runs
}

try {
  // ───────────────────────────────────────────────────────────── A. connect
  if (section('A. connect')) {
    const { ctx, p, errors } = await fresh()
    const n0 = (await items(p)).length
    const done = await midOf(p, 'done')
    const orders = await midOf(p, 'orders')
    await p.mouse.move(done.x, done.y)
    await frames(p)
    const dots = await p.evaluate(() => document.querySelectorAll('.d-overlay .d-h-connect').length)
    ok(dots === 4, `hovering a shape with nothing selected offers its four connect dots (${dots})`)
    await drag(p, done.leftDot, orders, 8)
    const after = await items(p)
    const made = after.filter((x) => x.kind === 'edge' && !/^e[1-7]$/.test(x.id))
    const edge = made[0]
    ok(after.length === n0 + 1 && made.length === 1, `one new edge exists (${n0} → ${after.length} items)`)
    ok(edge?.from?.el === 'done' && edge?.from?.side === 'left', `it leaves the left side of 'done' (from ${JSON.stringify(edge?.from)})`)
    ok(edge?.to?.el === 'orders', `it is glued to 'orders' (to ${JSON.stringify(edge?.to)})`)

    await p.keyboard.press('Escape')
    await frames(p)
    const r0 = edge ? await rectOf(p, edge.id) : null
    const o0 = await item(p, 'orders')
    const at = await midOf(p, 'orders')
    await drag(p, at, { x: at.x - 64, y: at.y - 40 })
    const r1 = edge ? await rectOf(p, edge.id) : null
    const o1 = await item(p, 'orders')
    ok(o1.x < o0.x && o1.y < o0.y, `'orders' moved by a drag (${o0.x},${o0.y} → ${o1.x},${o1.y})`)
    ok(!!r0 && !!r1 && !isDeepStrictEqual(r0, r1), `the new edge followed it on screen (${JSON.stringify(r0)} → ${JSON.stringify(r1)})`)

    await p.keyboard.press('Escape')
    await frames(p)
    const at2 = await midOf(p, 'orders')
    await p.mouse.click(at2.x, at2.y)
    await frames(p)
    const sel = await p.evaluate(() => [...window.bento.store.selection])
    ok(sel.length === 1 && sel[0] === 'orders', `a click selects 'orders' (${JSON.stringify(sel)})`)
    const beforeDel = await items(p)
    await p.keyboard.press('Delete')
    await frames(p)
    const afterDel = await items(p)
    const kept = afterDel.find((x) => x.id === edge?.id)
    const gone = beforeDel.map((x) => x.id).filter((id) => !afterDel.some((x) => x.id === id))
    ok(!!kept && kept.to.el === undefined && Number.isFinite(kept.to.x) && Number.isFinite(kept.to.y) && kept.from.el === 'done',
      `deleting 'orders' keeps the edge, its end now a free point (to ${JSON.stringify(kept?.to)})`)
    ok(isDeepStrictEqual(gone, ['orders']), `nothing else was deleted (${JSON.stringify(gone)})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }

  // ─────────────────────────────────────────────── B. notes, and text is text
  if (section('B. notes, and text is text')) {
    const { ctx, p, requests, errors } = await fresh()
    const TYPED = 'Hello <img src=x onerror="window.__pwned=1"> <b>x</b>'
    // empty paper: a page point with nothing on it, under no floating chrome
    const empty = await p.evaluate(() => {
      const c = window.bento.canvas
      const v = c.viewBox()
      const r = c.root.getBoundingClientRect()
      for (let fy = 0.9; fy > 0.5; fy -= 0.04) for (let fx = 0.3; fx < 0.7; fx += 0.05) {
        const pt = { x: v.x + v.w * fx, y: v.y + v.h * fy }
        const near = [[0, 0], [-110, -110], [110, 110], [-110, 110], [110, -110]].some(([dx, dy]) => c.hit({ x: pt.x + dx, y: pt.y + dy }))
        const s = c.toScreen(pt)
        const top = document.elementFromPoint(r.left + s.x, r.top + s.y)
        if (!near && top && c.root.contains(top) && !top.closest('.d-foot, .d-props')) return { x: r.left + s.x, y: r.top + s.y }
      }
      return null
    })
    ok(!!empty, `there is empty paper on screen to double-click (${JSON.stringify(empty)})`)
    const before = await items(p)
    await p.mouse.dblclick(empty.x, empty.y)
    await p.waitForFunction(() => document.querySelector('textarea.d-edit'), null, { timeout: 3000 }).catch(() => {})
    const mid = await items(p)
    const note = mid.find((x) => !before.some((b) => b.id === x.id))
    ok(mid.length === before.length + 1 && note?.kind === 'sticky', `a double-click on empty paper makes a sticky note (${note?.kind})`)
    await p.keyboard.type(TYPED)
    await p.keyboard.press('Escape')
    await frames(p)
    const typed = await p.evaluate((id) => {
      const it = window.bento.store.page.shapes.find((x) => x.id === id)
      const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)
      return {
        text: it?.text, shown: n?.textContent ?? '', editor: !!document.querySelector('textarea.d-edit'),
        img: document.querySelectorAll('.d-world img, .d-world image').length, b: document.querySelectorAll('.d-world b').length,
        pwned: window.__pwned,
      }
    }, note?.id)
    ok(typed.text === TYPED && !typed.editor, `the note's text is exactly what was typed (${JSON.stringify(typed.text)})`)
    ok(typed.img === 0 && typed.b === 0, `no img and no b element was made from it (img ${typed.img}, b ${typed.b})`)
    ok(typed.shown.includes('<img') && typed.shown.includes('<b>'), `the mounted node shows the literal characters (${JSON.stringify(typed.shown.slice(0, 60))})`)
    ok(typed.pwned === undefined, `nothing ran (window.__pwned is ${typed.pwned})`)

    const hostileId = 'a" onload="window.__pwned=3'
    const loaded = await p.evaluate((hostileId) => {
      const d = JSON.parse(window.bento.serialize())
      d.pages = [{
        id: 'p-1', name: 'Hostile', bg: 'red;background:url(https://example.invalid/x)',
        shapes: [
          { id: hostileId, kind: '"><script>window.__pwned=2<' + '/script>', x: 0, y: 0, w: 200, h: 120, text: 'still drawn',
            fill: 'url(javascript:alert(1))', stroke: '"/><script>window.__pwned=4<' + '/script>', color: 'red" onload="window.__pwned=5' },
          { id: 'plain', kind: 'rect', x: 300, y: 0, w: 120, h: 80, text: 'beside it' },
          { id: 'he', kind: 'edge', from: { el: hostileId }, to: { el: 'plain' }, text: '<script>window.__pwned=6<' + '/script>',
            stroke: 'url(https://example.invalid/s)', end: '"><script>window.__pwned=7<' + '/script>' },
        ],
      }]
      return window.bento.loadDoc(JSON.stringify(d))
    }, hostileId)
    await frames(p)
    await frames(p)
    const h = await p.evaluate((hostileId) => {
      const root = document.querySelector('.d-canvas')
      const node = [...root.querySelectorAll('.d-item')].find((x) => x.dataset.id === hostileId)
      const handlers = [...root.querySelectorAll('*')].filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).length
      const urls = [...root.querySelectorAll('*')].filter((e) => [...e.attributes].some((a) => /javascript:|https?:\/\/example/i.test(a.value) && a.name !== 'data-id' && a.name !== 'aria-label')).length
      return {
        mounted: root.querySelectorAll('.d-item').length, node: !!node, scripts: root.querySelectorAll('script').length,
        handlers, urls, pwned: window.__pwned, bg: getComputedStyle(root).backgroundImage.includes('example.invalid'),
        text: node?.textContent ?? '',
      }
    }, hostileId)
    ok(loaded === true && h.mounted === 3 && h.node && h.text.includes('still drawn'), `the hostile drawing loads and IS drawn (${h.mounted} nodes; hostile shape mounted: ${h.node})`)
    ok(h.scripts === 0 && h.handlers === 0, `no script element and no event-handler attribute inside the canvas (scripts ${h.scripts}, handlers ${h.handlers})`)
    ok(h.urls === 0 && !h.bg, `no url from the drawing reached a paint attribute or the paper (attributes ${h.urls}, paper ${h.bg})`)
    ok(h.pwned === undefined, `nothing ran (window.__pwned is ${h.pwned})`)
    ok(requests.length === 0, `still zero network requests (${JSON.stringify(requests.slice(0, 5))})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }

  // ───────────────────────────────────────────────────────────── C. keyboard
  if (section('C. keyboard')) {
    const { ctx, p, errors } = await fresh()
    await p.evaluate(() => window.bento.canvas.root.focus())
    await p.keyboard.press('Tab')
    await frames(p)
    const t = await p.evaluate(() => {
      const sel = [...window.bento.store.selection]
      const it = window.bento.store.page.shapes.find((x) => x.id === sel[0])
      return { sel, text: it?.text, kind: it?.kind, x: it?.x, y: it?.y, live: document.querySelector('.d-sr[aria-live]')?.textContent ?? '', depth: window.bento.store.undoDepth }
    })
    ok(t.sel.length === 1 && t.kind !== 'edge', `Tab selects exactly one shape (${JSON.stringify(t.sel)})`)
    ok(t.live.trim().length > 0 && t.live.includes(t.text), `the live region names it (${JSON.stringify(t.live)})`)
    await p.keyboard.press('ArrowRight')
    const n1 = await p.evaluate((id) => ({ x: window.bento.store.page.shapes.find((x) => x.id === id).x, depth: window.bento.store.undoDepth }), t.sel[0])
    ok(n1.x === t.x + 8 && n1.depth === t.depth + 1, `ArrowRight moves it by 8 in the model, one undo step (x ${t.x} → ${n1.x}; depth ${t.depth} → ${n1.depth})`)
    for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowRight')
    const n4 = await p.evaluate((id) => ({ x: window.bento.store.page.shapes.find((x) => x.id === id).x, depth: window.bento.store.undoDepth }), t.sel[0])
    ok(n4.x === t.x + 32 && n4.depth === t.depth + 1, `three more presses move it and still cost one step (x ${n4.x}; depth ${n4.depth})`)
    await p.keyboard.press('Meta+z')
    const back = await p.evaluate((id) => window.bento.store.page.shapes.find((x) => x.id === id).x, t.sel[0])
    ok(back === t.x, `one undo takes all four nudges back (x ${back})`)
    // the undo selected everything the step had moved (a frame carries what it
    // holds); go back to the one shape before editing its label
    await p.keyboard.press('Escape')
    await p.keyboard.press('Tab')
    await frames(p)
    await p.keyboard.press('Enter')
    const editor = await p.evaluate(() => { const ta = document.querySelector('textarea.d-edit'); return { there: !!ta, focused: document.activeElement === ta, value: ta?.value } })
    ok(editor.there && editor.focused && editor.value === t.text, `Enter opens the text editor on the label (${JSON.stringify(editor)})`)
    await p.keyboard.type('Typed by keyboard')
    await p.keyboard.press('Escape')
    await frames(p)
    const done = await p.evaluate((id) => ({
      text: window.bento.store.page.shapes.find((x) => x.id === id).text, editor: !!document.querySelector('textarea.d-edit'),
      shown: [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)?.textContent ?? '',
      focus: document.activeElement === window.bento.canvas.root,
    }), t.sel[0])
    ok(done.text === 'Typed by keyboard' && !done.editor, `typing and Escape commit the text (${JSON.stringify(done.text)})`)
    ok(done.shown.replace(/\s+/g, '').includes('Typedbykeyboard') && done.focus, `the node shows it and focus is back on the canvas (${JSON.stringify(done.shown)}; focus ${done.focus})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }

  // ──────────────────────────────────────────────────────────────── D. pages
  if (section('D. pages')) {
    const { ctx, p, errors } = await fresh()
    const state = () => p.evaluate(() => ({
      pages: window.bento.doc.pages.map((x) => ({ id: x.id, n: x.shapes.length, texts: x.shapes.map((s) => s.text).filter(Boolean) })),
      open: window.bento.store.pageId, tabs: document.querySelectorAll('.d-pages .d-tab').length,
      mounted: document.querySelectorAll('.d-world .d-item').length,
    }))
    const s0 = await state()
    await p.click('button[aria-label="Add a page"]')
    await frames(p)
    const s1 = await state()
    ok(s1.pages.length === 2 && s1.tabs === 2, `"Add a page" makes a second page (${s1.pages.length} pages, ${s1.tabs} tabs)`)
    ok(s1.open === s1.pages[1].id && s1.pages[1].n === 0 && s1.mounted === 0, `the new page is open and empty (${s1.pages[1].n} items, ${s1.mounted} nodes)`)
    await p.evaluate(() => { window.bento.add('rect', 100, 100, 'B') })
    await frames(p)
    const s2 = await state()
    ok(s2.pages[1].n === 1 && s2.mounted === 1, `a shape drawn on it is on it (${s2.pages[1].n} item, ${s2.mounted} node)`)
    await p.evaluate(() => window.bento.canvas.root.focus())
    await p.keyboard.press('Meta+z')
    await p.keyboard.press('Meta+z')
    await frames(p)
    const s3 = await state()
    ok(s3.pages.length === 1 && s3.pages[0].id === s0.pages[0].id && s3.pages[0].n === s0.pages[0].n && s3.tabs === 1 && s3.mounted === s0.mounted,
      `two undos lead back to the one page, drawn again (${s3.pages.length} page, ${s3.mounted} nodes)`)
    await p.keyboard.press('Shift+Meta+z')
    await p.keyboard.press('Shift+Meta+z')
    await frames(p)
    const s4 = await state()
    ok(s4.pages.length === 2 && s4.pages[1].id === s1.pages[1].id && s4.tabs === 2, `two redos bring the page back (${s4.pages.length} pages)`)
    ok(s4.pages[1]?.n === 1 && s4.pages[1]?.texts[0] === 'B', `and its shape with it (${JSON.stringify(s4.pages[1])})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }

  // ────────────────────────────────────────────────── E. scale and culling
  if (section('E. scale and culling')) {
    const { ctx, p, errors } = await fresh()
    const loadMs = await p.evaluate(async () => {
      const d = JSON.parse(window.bento.serialize())
      const shapes = []
      const COLS = 100, N = 5000
      for (let i = 0; i < N; i++) shapes.push({ id: `s${i}`, kind: i % 3 ? 'rect' : 'ellipse', x: (i % COLS) * 200, y: Math.floor(i / COLS) * 200, w: 120, h: 80, text: `Shape ${i}` })
      // 2,000 edges between neighbours: to the right, and every other one down
      for (let i = 0, made = 0; made < 2000; i++) {
        if (i % COLS === COLS - 1) continue
        const to = made % 2 ? i + COLS : i + 1
        shapes.push({ id: `c${made}`, kind: 'edge', from: { el: `s${i}` }, to: { el: `s${to}` } })
        made++
      }
      d.pages = [{ id: 'p-1', name: 'Big', shapes }]
      const json = JSON.stringify(d)
      const t0 = performance.now()
      window.bento.loadDoc(json)
      const t1 = performance.now()
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
      return { call: t1 - t0, settled: performance.now() - t0 }
    })
    // loadDoc fits the page; go to zoom 1 at the top-left corner of the grid
    await p.evaluate(() => window.bento.canvas.setCamera({ x: -40, y: -40, z: 1 }))
    await frames(p)
    const mountedIds = () => p.evaluate(() => [...document.querySelectorAll('.d-world .d-item')].map((n) => n.dataset.id).sort())
    const st = await p.evaluate(() => window.bento.stats())
    const ids0 = await mountedIds()
    ok(st.items === 7000 && st.zoom === 1, `the drawing holds 5,000 shapes and 2,000 edges, seen at zoom 1 (${st.items} items, zoom ${st.zoom})`)
    ok(st.mounted > 20 && st.mounted < 800, `only what the camera sees is mounted: ${st.mounted} of ${st.items}`)
    ok(st.mounted === ids0.length, `stats().mounted is the number of nodes in the DOM (${st.mounted} and ${ids0.length})`)
    const c = await p.evaluate(() => { const r = window.bento.canvas.root.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
    await p.mouse.move(c.x, c.y)
    const cam0 = await p.evaluate(() => window.bento.canvas.cam.x)
    await p.mouse.wheel(9000, 0)
    await p.waitForFunction((x0) => window.bento.canvas.cam.x > x0 + 8000, cam0, { timeout: 3000 }).catch(() => {})
    await frames(p)
    const ids1 = await mountedIds()
    const shared = ids1.filter((id) => ids0.includes(id)).length
    const cam1 = await p.evaluate(() => window.bento.canvas.cam.x)
    ok(cam1 - cam0 === 9000 && shared === 0 && ids1.length > 20, `a wheel pan far to the right mounts a different set (camera +${cam1 - cam0}; ${ids1.length} nodes, ${shared} shared with before)`)
    ok(ids1.length < 800 && ids1.length === (await p.evaluate(() => window.bento.stats().mounted)), `and it is still a small one (${ids1.length})`)
    await p.evaluate(() => window.bento.canvas.root.focus())
    await p.keyboard.press('1')
    await frames(p)
    const fit = await p.evaluate(() => {
      const cv = window.bento.canvas
      const b = cv.contentBounds(), v = cv.viewBox()
      return { inside: b.x >= v.x && b.y >= v.y && b.x + b.w <= v.x + v.w && b.y + b.h <= v.y + v.h, z: cv.cam.z, w: b.w, h: b.h, mounted: cv.stats().mounted }
    })
    ok(fit.inside && fit.z < 0.2, `"1" fits the whole ${Math.round(fit.w)} by ${Math.round(fit.h)} page in view (zoom ${fit.z.toFixed(3)}; ${fit.mounted} mounted)`)

    // report only: one pan to the next frame, and one step of a 100-shape drag
    await p.evaluate(() => window.bento.canvas.setCamera({ x: -40, y: -40, z: 1 }))
    await frames(p)
    const panMs = await p.evaluate(async () => {
      const root = window.bento.canvas.root
      const r = root.getBoundingClientRect()
      const t0 = performance.now()
      root.dispatchEvent(new WheelEvent('wheel', { deltaX: 1200, deltaY: 600, clientX: r.left + 400, clientY: r.top + 300, bubbles: true, cancelable: true }))
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res())))
      return performance.now() - t0
    })
    await p.evaluate(() => window.bento.canvas.setCamera({ x: -40, y: -40, z: 1 }))
    await frames(p)
    await p.evaluate(() => window.bento.select(Array.from({ length: 100 }, (_, i) => `s${200 + i}`)))
    await frames(p)
    // the third row: the first sits under the floating selection toolbar
    const grab = await midOf(p, 's202')
    await p.mouse.move(grab.x, grab.y)
    await p.mouse.down()
    await p.mouse.move(grab.x + 24, grab.y + 16)
    const stepMs = await p.evaluate(async ({ x, y }) => {
      const root = window.bento.canvas.root
      const t0 = performance.now()
      root.dispatchEvent(new PointerEvent('pointermove', { clientX: x + 48, clientY: y + 32, bubbles: true, pointerId: 1, buttons: 1 }))
      const t1 = performance.now()
      await new Promise((res) => requestAnimationFrame(() => res()))
      return { handler: t1 - t0, frame: performance.now() - t0 }
    }, grab)
    await p.mouse.up()
    await frames(p)
    const dragged = await p.evaluate(() => {
      const sh = window.bento.store.page.shapes
      return { first: sh.find((x) => x.id === 's200').x, last: sh.find((x) => x.id === 's299').x, other: sh.find((x) => x.id === 's0').x, depth: window.bento.store.undoDepth }
    })
    ok(dragged.first === 48 && dragged.last === 99 * 200 + 48 && dragged.other === 0 && dragged.depth === 1,
      `a drag of 100 selected shapes moves all of them, on screen or not, as one undo step (${JSON.stringify(dragged)})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    console.log(`  time  loadDoc of 7,000 items: ${loadMs.call.toFixed(1)} ms for the call, ${loadMs.settled.toFixed(1)} ms until two frames later (report only)`)
    console.log(`  time  one wheel pan at zoom 1, to the frame after the cull: ${panMs.toFixed(1)} ms (report only)`)
    console.log(`  time  one pointer-move step of a 100-shape drag: ${stepMs.handler.toFixed(1)} ms in the handler, ${stepMs.frame.toFixed(1)} ms to the next frame (report only)`)
    await ctx.close()
  }

  // ───────────────────────────────────────────────────────────── F. password
  if (section('F. password')) {
    const PASSWORD = 'correct horse 42'
    const { ctx, p, errors } = await fresh()
    const docId = await p.evaluate(() => window.bento.doc.docId)
    const plain = await p.evaluate(() => window.bento.file())
    await p.click('button.bkm-trigger[aria-label="More"]')
    await p.getByRole('menuitem', { name: 'Protect with a password…' }).click()
    await p.fill('input[aria-label="New password"]', PASSWORD)
    await p.fill('input[aria-label="Repeat the password"]', PASSWORD)
    await p.getByRole('button', { name: 'Set password' }).click()
    await p.waitForFunction(() => !document.querySelector('[role="dialog"]'), null, { timeout: 3000 }).catch(() => {})
    const html = await p.evaluate(() => window.bento.file())
    // every label and the title, less any words the empty shell itself carries
    // (its licence notice shares a phrase with one of the starter's notes)
    const shellText = readFileSync(fileURLToPath(SHELL_URL), 'utf8')
    const words = await p.evaluate(() => [window.bento.doc.title, ...window.bento.doc.pages.flatMap((pg) => pg.shapes.map((x) => x.text))].filter((x) => x && x.length > 3))
    const LEAKS = [...words, ...words.map((w) => w.slice(0, 24))].filter((w) => !shellText.includes(w))
    const leaked = LEAKS.filter((s) => html.includes(s))
    ok(LEAKS.length >= 20 && LEAKS.includes('Validate cart') && LEAKS.every((s) => plain.includes(s)), `control: the unprotected file does hold the drawing's words in plain text (${LEAKS.length} phrases)`)
    ok(leaked.length === 0 && !html.includes(docId), `the protected file holds none of the drawing's words, nor its docId (found ${JSON.stringify(leaked)})`)
    let env = null
    try { env = JSON.parse(blockOf(html)) } catch { /* reported by the check */ }
    ok(env?.format === 'bento/enc', `its #bento-doc block is a bento/enc envelope (format ${JSON.stringify(env?.format)}; keys ${JSON.stringify(env && Object.keys(env))})`)
    const file = join(dir, 'protected.bento.html')
    writeFileSync(file, html)
    const g = gate(file)
    ok(g.code === 0, `the splice-contract gate passes on the protected file (exit ${g.code} ${g.out})`)
    await ctx.close()

    const b = await fresh(pathToFileURL(file).href)
    const locked = await b.p.evaluate(() => ({ locked: window.bento.locked, doc: window.bento.doc === undefined, items: document.querySelectorAll('.d-item').length, input: !!document.querySelector('input[type="password"]') }))
    ok(locked.locked === true && locked.doc && locked.items === 0 && locked.input, `opening it shows the gate and no drawing (${JSON.stringify(locked)})`)
    if (!locked.input) throw new Error('the protected file did not open at its password gate')
    await b.p.fill('input[type="password"]', 'not the password')
    await b.p.keyboard.press('Enter')
    await b.p.waitForFunction(() => document.querySelector('.d-err')?.textContent, null, { timeout: 10000 }).catch(() => {})
    const wrong = await b.p.evaluate(() => ({ err: document.querySelector('.d-err')?.textContent ?? '', locked: window.bento.locked, doc: window.bento.doc === undefined, items: document.querySelectorAll('.d-item').length }))
    ok(wrong.err.length > 0 && wrong.locked === true && wrong.doc && wrong.items === 0, `a wrong password says so and stays locked (${JSON.stringify(wrong)})`)
    await b.p.fill('input[type="password"]', PASSWORD)
    await b.p.keyboard.press('Enter')
    await b.p.waitForFunction(() => window.bento?.doc, null, { timeout: 10000 }).catch(() => {})
    await frames(b.p)
    const opened = await b.p.evaluate(() => ({ docId: window.bento.doc?.docId, items: document.querySelectorAll('.d-world .d-item').length, text: window.bento.describe?.() ?? '' }))
    ok(opened.docId === docId && opened.items === 21 && opened.text.includes('Validate cart'), `the right password opens the same drawing (docId match ${opened.docId === docId}; ${opened.items} nodes)`)
    const again = await b.p.evaluate(() => window.bento.file?.())
    let env2 = null
    try { env2 = JSON.parse(blockOf(again)) } catch { /* reported by the check */ }
    ok(env2?.format === 'bento/enc' && !LEAKS.some((s) => again.includes(s)), `a file saved from that session is still encrypted (format ${JSON.stringify(env2?.format)})`)
    ok(errors.length === 0 && b.errors.length === 0 && b.requests.length === 0, `no page error, no request (${JSON.stringify([...errors, ...b.errors])}; ${JSON.stringify(b.requests)})`)
    await b.ctx.close()
  }

  // ───────────────────────────────────────────── G. refusals (the load contract)
  if (section('G. refusals')) {
    const shell = readFileSync(fileURLToPath(SHELL_URL), 'utf8')
    const EMPTY = '<script type="application/bento+json" id="bento-doc"><' + '/script>'
    ok(shell.split(EMPTY).length === 2, 'the build ships exactly one, empty, #bento-doc block')
    const withBlock = (name, text) => {
      const file = join(dir, name)
      writeFileSync(file, shell.replace(EMPTY, () => EMPTY.replace('><', '>' + text.replace(/</g, '\\u003c') + '<')))
      return pathToFileURL(file).href
    }
    const starter = await (async () => { const a = await fresh(); const d = await a.p.evaluate(() => JSON.parse(window.bento.serialize())); await a.ctx.close(); return d })()
    const cases = [
      ['another app\'s document', withBlock('slides.bento.html', JSON.stringify({ format: 'bento/slides', version: 1, docId: 'x', title: 'A deck', slides: [{ id: 's1', elements: [] }] }))],
      ['unreadable JSON', withBlock('broken.bento.html', '{not json')],
    ]
    for (const [name, url] of cases) {
      const r = await fresh(url)
      const s = await r.p.evaluate(() => ({
        card: document.querySelector('.d-card h1')?.textContent ?? '', refused: window.bento.refused, doc: window.bento.doc,
        canvas: document.querySelectorAll('.d-canvas, .d-item').length, hasDoc: 'doc' in window.bento, save: typeof window.bento.save,
      }))
      ok(/could not be opened/.test(s.card), `${name}: the "could not be opened" card is shown (${JSON.stringify(s.card)})`)
      ok(s.refused === true && s.doc === undefined && !s.hasDoc && s.save === 'undefined', `${name}: window.bento says refused and offers no drawing and no save (${JSON.stringify(s)})`)
      ok(s.canvas === 0 && r.errors.length === 0, `${name}: no canvas is mounted, no page error (${s.canvas}; ${JSON.stringify(r.errors)})`)
      await r.ctx.close()
    }
    const r = await fresh(withBlock('newer.bento.html', JSON.stringify({ ...starter, version: 99 })))
    const v = await r.p.evaluate(() => ({
      doc: !!window.bento.doc, version: window.bento.doc?.version, ro: window.bento.store?.readOnly, items: document.querySelectorAll('.d-world .d-item').length,
      save: [...document.querySelectorAll('.d-bar button')].filter((b) => b.textContent.trim() === 'Save' || /^Save/.test(b.title)).length,
      buttons: document.querySelectorAll('.d-bar button').length, status: document.querySelector('.d-status')?.textContent ?? '',
    }))
    ok(v.doc && v.version === 99 && v.ro === true && v.items === 21, `a version-99 drawing opens, read-only, and is drawn (${JSON.stringify({ version: v.version, ro: v.ro, items: v.items })})`)
    ok(v.save === 0 && v.buttons > 0, `the Save button is absent (${v.save} of ${v.buttons} bar buttons)`)
    ok(/newer/.test(v.status), `the status says it was made by a newer version (${JSON.stringify(v.status)})`)
    const m0 = await items(r.p)
    const r0 = await rectOf(r.p, 'pay')
    const at = await midOf(r.p, 'pay')
    await drag(r.p, at, { x: at.x + 80, y: at.y + 40 })
    const m1 = await items(r.p)
    const r1 = await rectOf(r.p, 'pay')
    ok(isDeepStrictEqual(m0, m1) && isDeepStrictEqual(r0, r1), `a drag changes neither the model nor the node (${JSON.stringify(r0)} → ${JSON.stringify(r1)})`)
    ok(r.errors.length === 0, `no page error (${JSON.stringify(r.errors)})`)
    await r.ctx.close()
  }

  // ─────────────────────────────────────────────── H. accessibility surface
  if (section('H. accessibility surface')) {
    const { ctx, p, errors } = await fresh()
    const shapes = (await items(p)).filter((x) => x.kind !== 'edge')
    await p.click('button[aria-label^="Outline"]')
    await p.waitForFunction(() => document.querySelectorAll('.d-outline .d-row').length > 0, null, { timeout: 3000 }).catch(() => {})
    const rows = await p.evaluate(() => [...document.querySelectorAll('.d-outline .d-row')].map((r) => r.textContent))
    // OPEN: the brief for this rig said 15 rows; the starter has 14 shapes (a
    // frame, eight flowchart shapes, four notes, one free text) and 7 edges.
    ok(rows.length === shapes.length && rows.length === 14, `the outline lists one row per shape on the page (${rows.length} rows, ${shapes.length} shapes)`)
    const idx = rows.findIndex((t) => t.startsWith('Charge card'))
    ok(idx >= 0 && /connects to/.test(rows[idx]), `a row says what its shape connects to (${JSON.stringify(rows[idx])})`)
    await p.locator('.d-outline .d-row').nth(idx).click()
    await frames(p)
    const sel = await p.evaluate(() => ({ sel: [...window.bento.store.selection], on: document.querySelectorAll('.d-outline .d-row.on').length, outline: document.querySelectorAll('.d-overlay .d-sel').length }))
    ok(isDeepStrictEqual(sel.sel, ['pay']) && sel.outline === 1, `clicking a row selects that shape (${JSON.stringify(sel)})`)
    const unnamed = () => p.evaluate(() => {
      const all = [...document.querySelectorAll('.d-btn, .d-swatch')]
      const bad = all.filter((b) => !((b.getAttribute('aria-label') || '').trim() || (b.getAttribute('title') || '').trim() || (b.textContent || '').trim()))
      return { n: all.length, swatches: document.querySelectorAll('.d-swatch').length, bad: bad.map((b) => b.outerHTML.slice(0, 120)) }
    })
    const withShape = await unnamed()
    ok(withShape.swatches > 5 && withShape.bad.length === 0, `with a shape selected, all ${withShape.n} buttons and swatches (${withShape.swatches} swatches) have a name (${JSON.stringify(withShape.bad)})`)
    await p.evaluate(() => window.bento.select(['e3']))
    await frames(p)
    const withEdge = await unnamed()
    ok(withEdge.swatches > 3 && withEdge.bad.length === 0, `with a connector selected, all ${withEdge.n} have a name (${JSON.stringify(withEdge.bad)})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }

  // ────────────────────────────────────────────────────────────── I. import
  if (section('I. import')) {
    const { ctx, p, requests, errors } = await fresh()
    const doc = () => p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); delete d.modified; return d })
    const choose = async (name, text) => {
      await p.getByRole('button', { name: 'More', exact: true }).click()
      const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.locator('.bkm-item', { hasText: 'Import from draw.io…' }).click()])
      await chooser.setFiles({ name, mimeType: 'application/xml', buffer: Buffer.from(text) })
    }
    const before = await doc()
    const cell = (id, style, value, x) => `<mxCell id="${id}" value="${value}" style="${style}" vertex="1" parent="1"><mxGeometry x="${x}" y="0" width="120" height="60" as="geometry"/></mxCell>`
    const IMG = '&lt;img src=https://example.test/a.png onerror=window.__pwned=1&gt;'
    const xml = `<mxfile><diagram name="Imported"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>`
      + cell('a', 'html=1;', `One${IMG}`, 0) + cell('b', '', IMG, 300) + cell('c', `shape=${IMG};`, 'Three', 600)
      + cell('d', 'shape=image;image=https://example.test/b.png;', 'Four', 900)
      + '<mxCell id="e" edge="1" parent="1" source="a" target="b" style=""><mxGeometry relative="1" as="geometry"/></mxCell>'
      + '</root></mxGraphModel></diagram></mxfile>'
    const imgs0 = await p.evaluate(() => document.querySelectorAll('img').length)
    await choose('x.drawio', xml)
    await p.waitForSelector('.bkd-card .d-lost')
    await frames(p)
    const after = await doc()
    const got = await p.evaluate(() => ({
      name: window.bento.store.page.name, texts: window.bento.store.page.shapes.map((s) => s.text).filter(Boolean),
      mounted: document.querySelectorAll('.d-world .d-item').length, imgs: document.querySelectorAll('img').length,
      pwned: window.__pwned ?? null, lost: [...document.querySelectorAll('.d-lost li')].map((n) => n.textContent),
    }))
    ok(after.pages.length === before.pages.length + 1 && isDeepStrictEqual(after.pages[0], before.pages[0]) && after.docId === before.docId,
      `the import adds a page and leaves the page that was there, and the docId, alone (${after.pages.length} pages)`)
    ok(got.name === 'Imported' && got.mounted === 5 && got.texts.includes('One') && got.texts.some((x) => x.startsWith('<img')),
      `the new page is open with its five items drawn; a label that was markup is text (${JSON.stringify(got.texts)}; ${got.mounted} nodes)`)
    ok(got.imgs === imgs0 && got.pwned === null && requests.length === 0,
      `nothing in it became an element, ran, or was asked for (img ${imgs0} → ${got.imgs}, __pwned ${got.pwned}, requests ${JSON.stringify(requests)})`)
    ok(got.lost.some((x) => x.includes('<img src=')) && got.lost.some((x) => /picture/.test(x)),
      `what was lost is listed, a hostile shape name as text (${JSON.stringify(got.lost)})`)
    await p.locator('.bkd-card button', { hasText: 'Done' }).click()
    await p.evaluate(() => window.bento.canvas.root.focus())
    await p.keyboard.press('ControlOrMeta+z')
    await frames(p)
    ok(isDeepStrictEqual((await doc()).pages, before.pages), 'one undo takes the whole import back')
    await choose('bad.drawio', xml.slice(0, 300))
    const said = await p.waitForFunction(() => /damaged/.test(document.body.innerText), null, { timeout: 5000 }).then(() => true, () => false)
    ok(said && isDeepStrictEqual((await doc()).pages, before.pages), 'a damaged file is refused, in words, and changes nothing')
    const refusedAs = async (name, text, words) => {
      // an earlier refusal may still be on screen
      await p.waitForFunction((w) => !document.body.innerText.includes(w), words, { timeout: 15000 })
      await choose(name, text)
      const said = await p.waitForFunction((w) => document.body.innerText.includes(w), words, { timeout: 15000 }).then(() => true, () => false)
      return said && isDeepStrictEqual((await doc()).pages, before.pages)
    }
    ok(await refusedAs('x.drawio', `<!DOCTYPE mxfile SYSTEM "https://example.test/d.dtd" [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;"><!ENTITY x SYSTEM "https://example.test/x">]>${xml.replace('Three', '&b;&x;')}`, 'damaged'),
      'a file with its own entities (one of them an address) is refused and changes nothing')

    // every place the format keeps an address, drawn on screen
    const A = 'https://example.test/'
    await choose('urls.drawio', '<?xml-stylesheet href="https://example.test/pi.css"?><!DOCTYPE mxfile SYSTEM "https://example.test/ext.dtd">'
      + `<mxfile><diagram name="Addresses"><mxGraphModel background="url(${A}bg)" backgroundImage="{&quot;src&quot;:&quot;${A}bi.png&quot;}"><root><mxCell id="0"/><mxCell id="1" parent="0"/>`
      + cell('a', `fillColor=url(${A}f);strokeColor=url(${A}s);fontColor=url(${A}c);fontSource=${A}font`, 'A', 0)
      + cell('b', `html=1;shape=image;image=${A}i.png;link=${A}l`, `&lt;a href=javascript:window.__pwned=2&gt;B&lt;/a&gt;&lt;img src=${A}v&gt;&lt;iframe src=${A}n&gt;&lt;/iframe&gt;&lt;link rel=stylesheet href=${A}k&gt;&lt;style&gt;@import '${A}y'&lt;/style&gt;`, 300)
      + `<mxCell id="e" edge="1" parent="1" source="a" target="b" style="strokeColor=url(${A}g);link=${A}h"><mxGeometry relative="1" as="geometry"/></mxCell>`
      + '</root></mxGraphModel></diagram></mxfile>')
    await p.waitForFunction(() => window.bento.store.page.name === 'Addresses', null, { timeout: 5000 })
    await frames(p)
    await p.waitForTimeout(300)
    const urls = await p.evaluate(() => ({
      drawn: document.querySelectorAll('.d-world .d-item').length, pwned: window.__pwned ?? null,
      html: document.querySelector('.d-world').innerHTML, page: JSON.stringify(window.bento.store.page),
    }))
    ok(urls.drawn === 3 && urls.pwned === null && !/example\.test|javascript:/.test(urls.html + urls.page) && requests.length === 0,
      `a file full of links and picture addresses is drawn with none of them, and asks for nothing (${urls.drawn} drawn, requests ${JSON.stringify(requests)})`)
    await p.locator('.bkd-card button', { hasText: 'Done' }).click()
    await p.evaluate(() => window.bento.canvas.root.focus())
    await p.keyboard.press('ControlOrMeta+z')
    await frames(p)

    // 1 GB of spaces in about 1 MB. Counts what this browser's own decompressor
    // takes in: each byte of that is at most 1,032 bytes built in memory.
    const block = deflateRawSync(Buffer.alloc(1 << 20, 0x20), { finishFlush: constants.Z_FULL_FLUSH })
    const bomb = Buffer.concat([...Array(1024).fill(block), deflateRawSync(Buffer.alloc(0))])
    await p.evaluate(() => {
      const Real = window.DecompressionStream
      const seen = window.__inflate = { fed: 0, most: 0, made: 0 }
      window.DecompressionStream = function (how) {
        const real = new Real(how)
        const w = real.writable.getWriter(), r = real.readable.getReader()
        return {
          writable: new WritableStream({
            write(c) { seen.fed += c.length; seen.most = Math.max(seen.most, c.length); return w.write(c) },
            close: () => w.close(), abort: (why) => w.abort(why),
          }),
          readable: new ReadableStream({
            async pull(c) { const { done, value } = await r.read(); if (done) c.close(); else { seen.made += value.length; c.enqueue(value) } },
            cancel: (why) => r.cancel(why),
          }, { highWaterMark: 0 }),
        }
      }
    })
    const large = await refusedAs('bomb.drawio', `<mxfile><diagram>${bomb.toString('base64')}</diagram></mxfile>`, 'too large')
    const seen = await p.evaluate(() => window.__inflate)
    const MB = 1024 * 1024
    ok(large && seen.made > 64 * MB && seen.made < 72 * MB, `a body that would inflate to 1 GB is refused, and stopped at 64 MB (${(seen.made / MB).toFixed(1)} MB came out)`)
    ok(seen.most === 4096 && seen.fed < bomb.length / 4, `the decompressor was fed a little at a time (${seen.fed} of ${bomb.length} bytes, at most ${seen.most} at once)`)
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ─────────────────────────────────────────── J. turning, waypoints, touch
  const J = section('J. turning, waypoints, touch')
  // one rectangle, a second one, a frame and a connector, seen at zoom 1
  const board = async (p) => {
    await p.evaluate(() => {
      const d = JSON.parse(window.bento.serialize())
      d.pages = [{ id: 'p-1', name: 'J', shapes: [
        { id: 'r', kind: 'rect', x: 400, y: 300, w: 160, h: 80, text: 'turn me' },
        { id: 'q', kind: 'rect', x: 880, y: 440, w: 160, h: 80, text: 'other' },
        { id: 'f', kind: 'frame', x: 0, y: 700, w: 200, h: 80 },
        { id: 'k', kind: 'edge', from: { el: 'r', side: 'right' }, to: { el: 'q', side: 'left' }, route: 'straight' },
      ] }]
      window.bento.loadDoc(JSON.stringify(d))
    })
    await frames(p) // loadDoc fits the page a frame later
    await p.evaluate(() => { window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }); window.bento.canvas.root.focus() })
    await frames(p)
  }
  const depth = (p) => p.evaluate(() => window.bento.store.undoDepth)
  const pick = async (p, ids) => { await p.evaluate((ids) => { window.bento.select(ids); window.bento.canvas.root.focus() }, ids); await frames(p) }
  /** The middle of the first overlay handle matching `sel`, in viewport pixels. */
  const handle = (p, sel, n = 0) => p.evaluate(([sel, n]) => {
    const h = document.querySelectorAll(`.d-overlay ${sel}`)[n]
    if (!h) return null
    const r = h.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  }, [sel, n])
  const undo = async (p) => { await p.keyboard.press('ControlOrMeta+z'); await frames(p) }
  if (J) {
    const { ctx, p, errors } = await fresh()
    await board(p)
    await pick(p, ['r'])
    const r0 = await rectOf(p, 'r')
    const mid = await midOf(p, 'r')
    const c = { x: r0.x + r0.w / 2, y: r0.y + r0.h / 2 }
    const d0 = await depth(p)
    await drag(p, await handle(p, '.d-h-rotate'), { x: c.x + 150, y: c.y })
    const r1 = await rectOf(p, 'r')
    const turned = await item(p, 'r')
    ok(turned.rot === 90 && near(r1.w, r0.h) && near(r1.h, r0.w) && near(r1.x + r1.w / 2, c.x), `the handle turns a shape about its middle, on screen too (rot ${turned.rot}; ${r0.w}×${r0.h} → ${r1.w}×${r1.h})`)
    ok(await depth(p) === d0 + 1, `as one undo step (${d0} → ${await depth(p)})`)

    // the east handle of a shape turned 90° points down the screen
    const east = await p.evaluate(() => {
      const c = window.bento.canvas, box = c.root.getBoundingClientRect()
      const s = window.bento.store.page.shapes.find((x) => x.id === 'r')
      const q = c.toScreen({ x: s.x + s.w / 2, y: s.y + s.h / 2 + s.w / 2 })
      return { x: box.left + q.x, y: box.top + q.y }
    })
    await drag(p, east, { x: east.x, y: east.y + 40 })
    const r2 = await rectOf(p, 'r')
    const sized = await item(p, 'r')
    ok(near(sized.w, 200) && near(sized.h, 80) && sized.rot === 90 && near(r2.y, r1.y) && near(r2.h, r1.h + 40),
      `a turned shape is sized along its own side, and its far side stays put (w ${sized.w}, top ${r1.y} → ${r2.y})`)
    await undo(p)
    await undo(p)
    const back = await item(p, 'r')
    ok(back.rot === undefined && isDeepStrictEqual(await rectOf(p, 'r'), r0), `two undos take the size and the turn back, and upright is not written (${JSON.stringify(back.rot)})`)

    await pick(p, ['r'])
    const grip = await handle(p, '.d-h-rotate')
    await p.mouse.move(grip.x, grip.y)
    await p.mouse.down()
    await p.mouse.move(c.x + 100, c.y + 20, { steps: 4 })
    const during = (await item(p, 'r')).rot
    await p.keyboard.press('Escape')
    await p.mouse.up()
    await frames(p)
    ok(during > 0 && (await item(p, 'r')).rot === undefined && await depth(p) === d0, `Escape during a turn puts it back and records nothing (was ${during}°)`)

    await pick(p, ['r', 'f'])
    await p.keyboard.press('.')
    await p.keyboard.press('.')
    await p.keyboard.press('<')
    await frames(p)
    ok((await item(p, 'r')).rot === 29 && (await item(p, 'f')).rot === undefined && await depth(p) === d0 + 1,
      `. turns by 15° and < back by 1°, joined into one step; a frame is not turned (${(await item(p, 'r')).rot}°)`)
    await undo(p)
    ok((await item(p, 'r')).rot === undefined && !!mid, 'one undo takes the keyboard turns back')

    // ── the toolbar buttons, by keyboard
    const toolbar = async (label) => {
      // wider than a phone, the selection's controls are in the Format panel
      const b = p.locator('.d-format').getByRole('button', { name: label, exact: true })
      const n = await b.count()
      return { b, n, title: n ? await b.getAttribute('title') : null }
    }
    const inCanvas = () => p.evaluate(() => document.activeElement === window.bento.canvas.root)
    await pick(p, ['r'])
    const TURN = 'Turn 15° (. and , turn it back)'
    const turnBtn = await toolbar(TURN)
    const t0 = await depth(p)
    if (turnBtn.n) { await turnBtn.b.focus(); await p.keyboard.press('Enter') }
    await frames(p)
    const once = (await item(p, 'r')).rot
    const kept = await inCanvas()
    await p.keyboard.press(',')
    await frames(p)
    ok(turnBtn.n === 1 && turnBtn.title === TURN && once === 15 && kept, `the turn button is named, Enter on it turns 15°, and the keys still reach the canvas (${JSON.stringify([turnBtn.n, turnBtn.title, once, kept])})`)
    ok((await item(p, 'r')).rot === undefined, 'so the , key turns it straight back')
    while (await depth(p) > t0) await undo(p)
    await pick(p, ['f'])
    ok((await toolbar(TURN)).n === 0, 'a frame is not offered the turn button')
    await pick(p, ['k'])
    const ADD = 'Add a waypoint (Shift+W)'
    const addBtn = await toolbar(ADD)
    if (addBtn.n) { await addBtn.b.focus(); await p.keyboard.press('Space') }
    await frames(p)
    const made = (await item(p, 'k')).pts
    const there = await inCanvas()
    await p.keyboard.press('ArrowDown')
    await frames(p)
    const nudged = (await item(p, 'k')).pts
    ok(addBtn.n === 1 && addBtn.title === ADD && made?.length === 2 && there && nudged?.[1] === made[1] + 8,
      `the waypoint button is named, Space on it adds one, and the arrow keys move it (${JSON.stringify([addBtn.title, made, there, nudged])})`)
    while (await depth(p) > t0) await undo(p)
    await p.keyboard.press('Escape')

    // ── waypoints
    await pick(p, ['k'])
    const k0 = await item(p, 'k')
    const rk0 = await rectOf(p, 'k')
    const add = await handle(p, '.d-h-add')
    const d1 = await depth(p)
    await drag(p, add, { x: add.x, y: add.y + 160 })
    const k1 = await item(p, 'k')
    const rk1 = await rectOf(p, 'k')
    ok(k1.pts?.length === 2 && rk1.h > rk0.h + 60 && await depth(p) === d1 + 1,
      `dragging the middle of a connector makes a waypoint and bends the line on screen, one step (${JSON.stringify(k1.pts)}; height ${rk0.h} → ${rk1.h})`)
    const way = await handle(p, '.d-h-way')
    await drag(p, way, { x: way.x + 80, y: way.y - 40 })
    const k2 = await item(p, 'k')
    ok(k2.pts.length === 2 && k2.pts[0] === k1.pts[0] + 80 && k2.pts[1] === k1.pts[1] - 40 && await depth(p) === d1 + 2, `dragging the waypoint moves it, one step (${JSON.stringify(k2.pts)})`)
    const way2 = await handle(p, '.d-h-way')
    await p.mouse.move(way2.x, way2.y)
    await p.mouse.down()
    await p.mouse.move(way2.x + 90, way2.y + 50, { steps: 4 })
    const moved = (await item(p, 'k')).pts
    await p.keyboard.press('Escape')
    await p.mouse.up()
    await frames(p)
    ok(!isDeepStrictEqual(moved, k2.pts) && isDeepStrictEqual(await item(p, 'k'), k2) && await depth(p) === d1 + 2, 'Escape during a waypoint drag puts it back')
    const way3 = await handle(p, '.d-h-way')
    await p.mouse.dblclick(way3.x, way3.y)
    await frames(p)
    ok((await item(p, 'k')).pts === undefined && !(await p.$('textarea.d-edit')) && await depth(p) === d1 + 3, 'a double-click on a waypoint removes it, one step')
    await undo(p)
    await undo(p)
    await undo(p)
    ok(isDeepStrictEqual(await item(p, 'k'), k0), 'three undos bring the straight connector back')

    // ── waypoints by keyboard
    await pick(p, ['r'])
    const d2 = await depth(p)
    await p.keyboard.press('e')
    const sel = await p.evaluate(() => [...window.bento.store.selection])
    await p.keyboard.press('Shift+W')
    const live = await p.evaluate(() => document.querySelector('.d-sr[aria-live]').textContent)
    const a0 = (await item(p, 'k')).pts
    for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowDown')
    await frames(p)
    const a1 = (await item(p, 'k')).pts
    ok(isDeepStrictEqual(sel, ['k']) && a0?.length === 2 && /1 of 1/.test(live), `E reaches the shape's connector, Shift+W adds a waypoint and says so (${JSON.stringify(sel)}, ${JSON.stringify(live)})`)
    ok(a1[0] === a0[0] && a1[1] === a0[1] + 24 && await depth(p) === d2 + 2, `three arrow presses move the waypoint 24 down, one step (${JSON.stringify(a0)} → ${JSON.stringify(a1)})`)
    await undo(p)
    const undone = (await item(p, 'k')).pts
    await p.keyboard.press('Escape') // lets go of the waypoint, not the connector
    const still = await p.evaluate(() => [...window.bento.store.selection])
    await p.keyboard.press('w')
    await p.keyboard.press('Delete')
    await frames(p)
    ok(isDeepStrictEqual(undone, a0) && isDeepStrictEqual(still, ['k']) && !!(await item(p, 'k')) && (await item(p, 'k')).pts === undefined, `one undo takes the arrows back; W then Delete removes the waypoint, not the connector (${JSON.stringify([undone, await item(p, 'k')])})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }
  if (J) {
    // In Chromium, real touches through the browser's own input path. No
    // multi-touch input reaches Playwright's WebKit: there, the finger gestures
    // are synthetic pointer events, which prove this app's code in that engine
    // and NOT WebKit's touch handling (its own pan and pinch, touch-action,
    // pointercancel, capture). Only the single tap is real there.
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 }, hasTouch: true })
    const errors = []
    await ctx.route(/^https?:/, (r) => r.abort())
    await ctx.routeWebSocket(/.*/, (ws) => ws.close())
    const p = await ctx.newPage()
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(SHELL_URL)
    await p.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
    await board(p)
    const cdp = WEBKIT ? null : await ctx.newCDPSession(p)
    let down = []
    const touch = async (type, pts) => {
      if (cdp) await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, id) => ({ x: q.x, y: q.y, id })) })
      else {
        // which fingers went down, moved or lifted, as the browser would say it
        const send = (kind, id, q) => p.evaluate(([kind, id, q]) => {
          window.bento.canvas.root.dispatchEvent(new PointerEvent(kind, {
            pointerId: 100 + id, pointerType: 'touch', isPrimary: id === 0, clientX: q.x, clientY: q.y, button: kind === 'pointermove' ? -1 : 0, bubbles: true, cancelable: true,
          }))
        }, [kind, id, q])
        for (let id = 0; id < Math.max(down.length, pts.length); id++) {
          if (!pts[id]) await send('pointerup', id, down[id])
          else await send(down[id] ? 'pointermove' : 'pointerdown', id, pts[id])
        }
        down = pts
      }
      await frames(p)
    }
    const doc = () => p.evaluate(() => JSON.stringify(window.bento.store.page))
    const cam = () => p.evaluate(() => ({ ...window.bento.canvas.cam }))
    const pageAt = (q) => p.evaluate((q) => window.bento.canvas.toPage(q.x, q.y), q)
    const r = await rectOf(p, 'r')
    const m = { x: r.x + r.w / 2, y: r.y + r.h / 2 }
    const before = await doc()
    const d0 = await depth(p)

    // a finger starts to move a shape, and then a second one lands
    await touch('touchStart', [m])
    await touch('touchMove', [{ x: m.x + 40, y: m.y + 40 }])
    const mid = await doc()
    const A = { x: m.x + 40, y: m.y + 40 }, B = { x: m.x + 140, y: m.y + 40 }
    await touch('touchStart', [A, B])
    const held = await doc()
    const under = await pageAt({ x: (A.x + B.x) / 2, y: A.y })
    const A2 = { x: A.x - 20, y: A.y + 30 }, B2 = { x: A.x + 180, y: A.y + 30 }
    await touch('touchMove', [{ x: A.x - 10, y: A.y + 15 }, { x: A.x + 140, y: A.y + 15 }])
    await touch('touchMove', [A2, B2])
    const z1 = (await cam()).z
    const under1 = await pageAt({ x: (A2.x + B2.x) / 2, y: A2.y })
    ok(mid !== before && held === before, 'a second finger puts back what the first had started')
    ok(near(z1, 2, 0.05) && near(under1.x, under.x) && near(under1.y, under.y), `fingers twice as far apart zoom to twice the size, about the point between them (zoom ${z1.toFixed(2)}; ${JSON.stringify(under)} → ${JSON.stringify(under1)})`)
    await touch('touchEnd', [A2])
    const c1 = await cam()
    await touch('touchMove', [{ x: A2.x + 60, y: A2.y + 60 }])
    await touch('touchEnd', [])
    ok(isDeepStrictEqual(await cam(), c1) && await doc() === before && await depth(p) === d0, 'the finger left behind moves nothing; the drawing and its undo steps are as they were')

    await p.evaluate(() => { window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }); window.bento.canvas.setTool({ t: 'place', kind: 'rect' }) })
    await touch('touchStart', [{ x: 300, y: 600 }])
    await touch('touchStart', [{ x: 300, y: 600 }, { x: 400, y: 600 }])
    await touch('touchMove', [{ x: 320, y: 600 }, { x: 380, y: 600 }])
    await touch('touchEnd', [])
    ok(await doc() === before && await depth(p) === d0, 'a pinch with a shape tool chosen places nothing')
    await p.evaluate(() => window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }))
    await p.touchscreen.tap(300, 600)
    await frames(p)
    ok((await items(p)).length === 5 && await depth(p) === d0 + 1, 'a single tap still places it')
    await p.evaluate(() => { window.bento.canvas.root.focus() })
    await undo(p)

    await pick(p, ['r'])
    const grip = await handle(p, '.d-h-rotate')
    // a fingertip off the handle, where a mouse would miss
    await touch('touchStart', [{ x: grip.x + 12, y: grip.y }])
    const from = await p.evaluate((q) => { const b = window.bento.canvas.toPage(q.x, q.y); const s = window.bento.store.page.shapes.find((x) => x.id === 'r'); return Math.atan2(b.y - s.y - s.h / 2, b.x - s.x - s.w / 2) }, { x: grip.x + 12, y: grip.y })
    const to = { x: grip.x + 80, y: grip.y + 40 }
    const want = Math.round(((Math.atan2(to.y - m.y, to.x - m.x) - from) * 180) / Math.PI)
    await touch('touchMove', [to])
    await touch('touchEnd', [])
    ok((await item(p, 'r')).rot === want && want > 10 && await depth(p) === d0 + 1, `a finger turns a shape from near its handle, one step (${(await item(p, 'r')).rot}°, want ${want}°)`)
    await undo(p)

    await pick(p, ['k'])
    const add = await handle(p, '.d-h-add')
    await touch('touchStart', [{ x: add.x, y: add.y + 10 }])
    await touch('touchMove', [{ x: add.x, y: add.y + 60 }])
    await touch('touchMove', [{ x: add.x, y: add.y + 120 }])
    await touch('touchEnd', [])
    ok((await item(p, 'k')).pts?.length === 2 && await depth(p) === d0 + 1, `a finger makes a waypoint, one step (${JSON.stringify((await item(p, 'k')).pts)})`)
    await undo(p)
    ok(await doc() === before && errors.length === 0, `undo leaves the drawing as it was, and no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }

  // ─────────────────────────────────────────────────────────── K. languages
  if (section('K. languages')) {
    const { ctx, p, requests, errors } = await fresh()
    // the drawing, without the live-collaboration capability the session
    // keeps beside it (docclass.ts): a save writes it disarmed, and that is
    // not an edit of the drawing
    const doc = () => p.evaluate(() => JSON.stringify({ ...window.bento.doc, collab: undefined }))
    const names = () => p.evaluate(() => ({
      undo: document.querySelector('.d-bar .d-btn[title*="Z)"]')?.title, save: document.querySelector('.d-bar .d-primary').textContent,
      shapes: document.querySelector('.bkm-trigger .bkm-label').textContent, canvas: window.bento.canvas.root.getAttribute('aria-label'),
      item: document.querySelector('.d-item[data-id="check"]').getAttribute('aria-label'), lang: document.documentElement.lang,
    }))
    const before = await doc()
    await p.click('button.bkm-trigger[aria-label="More"]')
    await p.getByRole('menuitem', { name: 'About bento/draw' }).click()
    await p.selectOption('.d-lang select', 'de')
    await frames(p)
    const de = await names()
    const again = await p.evaluate(() => [document.querySelector('[role="dialog"] h2')?.textContent, document.querySelector('.d-lang select')?.value])
    ok(de.lang === 'de' && /Rückgängig/.test(de.undo) && de.save === 'Speichern' && de.shapes === 'Formen' && de.canvas === 'Zeichenfläche' && de.item === 'Validate cart, Prozess',
      `choosing German in About changes the words already on screen (${JSON.stringify(de)})`)
    ok(/Über bento\/draw/.test(again[0] ?? '') && again[1] === 'de', `the dialog comes back in German (${JSON.stringify(again)})`)
    const state = await p.evaluate(() => ({ depth: window.bento.store.undoDepth, dirty: window.bento.store.dirty }))
    const html = await p.evaluate(() => window.bento.file())
    ok(await doc() === before && state.depth === 0 && !state.dirty && /^<!DOCTYPE html>\s*<html lang="en">/.test(html),
      `the drawing is not edited, and the choice is not in the saved file (${JSON.stringify(state)}; ${html.slice(0, 40).replace(/\s+/g, ' ')})`)
    const q = await ctx.newPage()
    await q.goto(SHELL_URL)
    await q.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
    ok(await q.evaluate(() => document.querySelector('.d-bar .d-primary').textContent) === 'Speichern', 'it is remembered by this browser')
    await q.close()

    // with another dialog open and half filled in
    await p.keyboard.press('Escape')
    await p.evaluate(() => window.bento.select(['check']))
    await p.locator('.d-bar .bkm-trigger').last().click()
    await p.getByRole('menuitem', { name: 'Mit Passwort schützen…' }).click()
    await p.locator('[role="dialog"] input').first().fill('half typed')
    await p.evaluate(() => window.bento.i18n.setLocale('fr'))
    await frames(p)
    const fr = await names()
    const held = await p.evaluate(() => ({
      dialogs: document.querySelectorAll('[role="dialog"]').length, typed: document.querySelector('[role="dialog"] input')?.value,
      props: [...document.querySelectorAll('.d-format .d-section')].map((n) => n.textContent).find((x) => /^Rempl/.test(x)), zoom: document.querySelector('.d-pct').title,
    }))
    ok(held.dialogs === 1 && held.typed === 'half typed' && fr.lang === 'fr' && /Annuler/.test(fr.undo) && fr.save === 'Enregistrer' && fr.shapes === 'Formes'
      && fr.canvas === 'Zone de dessin' && /Processus/.test(fr.item) && held.props === 'Remplissage' && held.zoom === 'Zoom à 100 %',
    `with a dialog open, the bar, the properties, the zoom and the canvas all change behind it, and it keeps what was typed (${JSON.stringify([fr, held])})`)

    // the audit: every word the app shows is wrapped, except what the drawing
    // says and the marks on a few buttons
    await p.keyboard.press('Escape')
    await p.evaluate(() => { window.bento.i18n.setLocale('x-pseudo'); window.bento.select(['check']) })
    await frames(p)
    const open = [() => p.evaluate(() => {}), () => p.evaluate(() => document.querySelectorAll('.d-bar .bkm-trigger')[0].click()),
      () => p.evaluate(() => [...document.querySelectorAll('.d-bar .bkm-trigger')].at(-1).click()), () => p.evaluate(() => window.bento.select(['e3']))]
    const loose = new Set()
    let heard = 0, rows = 0
    for (const step of open) {
      await step()
      await frames(p)
      const got = await p.evaluate(() => {
        const own = new Set(window.bento.doc.pages.flatMap((pg) => [pg.name, ...pg.shapes.map((s) => s.text)]).concat(window.bento.doc.title).filter(Boolean))
        const said = []
        for (const n of document.querySelectorAll('#app *')) {
          // a closed menu keeps its last rows, and is filled again when it opens
          if (n.closest('.d-world, svg') || !n.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue
          // the wordmark is a name, and a tool's corner letter is its key (aria-hidden; the tip says it)
          if (n.closest('.d-logo > b, .d-key')) continue
          for (const a of ['title', 'aria-label', 'placeholder']) if (n.getAttribute(a)) said.push(n.getAttribute(a))
          // a key hint is a key (keyLabel), not a word, as in section T
          if (n.tagName === 'KBD') continue
          for (const c of n.childNodes) if (c.nodeType === 3 && c.data.trim()) said.push(c.data.trim())
        }
        const plain = (x) => !x.includes('⟦') && !own.has(x) && !/^(A−|A\+|↻|\+◦|[−+×]|\d+%|[XYWH∠])$/.test(x)
        return { n: said.length, rows: [...document.querySelectorAll('.bkm-item')].filter((n) => n.checkVisibility({ visibilityProperty: true, opacityProperty: true })).length, bad: said.filter(plain) }
      })
      heard += got.n
      rows += got.rows
      for (const x of got.bad) loose.add(x)
    }
    ok(heard > 100 && rows > 25 && loose.size === 0, `every word in the bar, the menus and the properties goes through t() (${heard} looked at, ${rows} of them menu rows; not: ${JSON.stringify([...loose])})`)
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ─────────────────────────────────────────────────────────── L. the still
  if (section('L. the still')) {
    const { ctx, p, requests, errors } = await fresh()
    const write = (name, html) => { const f = join(dir, name); writeFileSync(f, html); return pathToFileURL(f).href }
    const REMOVER = /<script data-bento-preview[\s\S]*?<\/script>/
    /** The still in a saved file, read by a parser that runs nothing. */
    const read = (html) => p.evaluate((html) => {
      const d = new DOMParser().parseFromString(html, 'text/html')
      const all = [...d.querySelectorAll('[data-bento-preview]')]
      const host = all.find((n) => n.localName === 'div')
      const inside = host ? [...host.querySelectorAll('*')] : []
      const attrs = inside.flatMap((n) => [...n.attributes].map((a) => [a.name, a.value]))
      return {
        hosts: all.filter((n) => n.localName === 'div').length, removers: all.filter((n) => n.localName === 'script').length,
        next: host?.nextSibling?.nodeName === 'SCRIPT' && host.nextSibling.hasAttribute('data-bento-preview'),
        tags: [...new Set(inside.map((n) => n.localName))].sort(),
        bad: attrs.filter(([k, v]) => /^on/i.test(k) || /^(xlink:)?(href|src|srcset|action)$/i.test(k) || (k !== 'xmlns' && /url\(|https?:|javascript:|data:|@import/i.test(v))),
        bytes: host ? new TextEncoder().encode(host.innerHTML).length : 0, text: host?.textContent ?? '',
      }
    }, html)

    const plain = await p.evaluate(() => window.bento.file())
    const one = await read(plain)
    ok(one.hosts === 1 && one.removers === 1 && one.next, `the script that deletes the still follows it at once, with nothing between, not even space (${JSON.stringify([one.hosts, one.removers, one.next])})`)

    // script off in the engine itself, so no loader, app or remover runs
    const off = await ctx.newPage()
    const cdp = await ctx.newCDPSession(off)
    await cdp.send('Emulation.setScriptExecutionDisabled', { value: true })
    await off.goto(write('still.bento.html', plain))
    const svg = await off.locator('[data-bento-preview] svg').boundingBox()
    const word = await off.locator('[data-bento-preview] svg text').first().boundingBox()
    const ran = await off.locator('.d-canvas').count()
    ok(ran === 0 && svg?.width === 1440 && svg.height === 900 && word?.width > 5 && word.x >= 0 && word.y >= 0 && word.x < 1440 && word.y < 900,
      `with script off, the app does not run, and the still fills the window with its words on screen (${JSON.stringify([ran, svg, word])})`)
    await off.close()

    // hostile words, colours and paper
    const E = 'https://example.test/'
    await p.evaluate((E) => {
      const d = JSON.parse(window.bento.serialize())
      const evil = `"><script src=${E}s><` + `/script><img src=${E}i onerror=window.__pwned=1><a href=${E}a>`
      d.pages = [{ id: 'p-1', name: 'H', bg: `url(${E}b)`, shapes: [
        { id: 'a', kind: 'rect', x: 0, y: 0, w: 300, h: 200, text: evil, fill: `url(${E}f)`, stroke: evil, color: `red" onload="x` },
        { id: 'k', kind: 'edge', from: { el: 'a' }, to: { x: 600, y: 60 }, text: evil, stroke: `url(${E}k)` },
      ] }]
      window.bento.loadDoc(JSON.stringify(d))
    }, E)
    const evil = await read(await p.evaluate(() => window.bento.file()))
    ok(evil.hosts === 1 && evil.text.includes('onerror') && evil.bad.length === 0 && evil.tags.every((x) => ['div', 'g', 'path', 'rect', 'svg', 'text', 'tspan'].includes(x)),
      `a hostile drawing's words are in its still as text; no script, handler, link or address is (${JSON.stringify([evil.tags, evil.bad])})`)

    // past the budget with its words, then without them
    const sized = async (n, text) => {
      await p.evaluate(([n, text]) => {
        const d = JSON.parse(window.bento.serialize())
        d.pages = [{ id: 'p-1', name: 'B', shapes: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, kind: 'rect', x: (i % 40) * 160, y: Math.floor(i / 40) * 100, w: 120, h: 60, text: `${text} ${i}` })) }]
        window.bento.loadDoc(JSON.stringify(d))
      }, [n, text])
      return read(await p.evaluate(() => window.bento.file()))
    }
    const big = await sized(300, 'a fairly long label on every one of these shapes')
    const huge = await sized(1900, 'word')
    const LIMIT = 64 * 1024 + 1024 // and the element around the picture
    ok(big.hosts === 1 && big.bytes <= LIMIT && big.tags.includes('svg') && !big.tags.includes('text') && huge.hosts === 1 && huge.bytes <= LIMIT && !huge.tags.includes('svg'),
      `a large drawing's still stays in its budget: no words, then only the title (${big.bytes} and ${huge.bytes} bytes)`)

    // Each save reopened WITH its still in the page, so the next save starts
    // from a copy that holds one. A still that was added to would pile up.
    let html = plain
    const counts = []
    // a context of their own: a tab of the same drawing left open here would
    // be live with each one (section X) and hand it the drawing it holds
    const gens = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    await gens.route(/^https?:/, (r) => r.abort())
    for (let i = 0; i < 3; i++) {
      const g = await gens.newPage()
      await g.goto(write(`gen${i}.bento.html`, html.replace(REMOVER, '')))
      await g.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
      const had = await g.evaluate(() => document.querySelectorAll('div[data-bento-preview]').length)
      const twice = await g.evaluate(async () => { await window.bento.file(); return window.bento.file() })
      const got = await read(twice)
      counts.push([had, got.hosts, got.removers, twice.length])
      html = twice
      await g.close()
    }
    await gens.close()
    ok(counts.every(([had, h, r]) => had === 1 && h === 1 && r === 1) && Math.abs(counts[2][3] - counts[0][3]) < 200,
      `saving over and over never piles stills up (held before, stills, scripts, size: ${JSON.stringify(counts)})`)

    // encrypted, opened with its password, and saved again
    const PASSWORD = 'correct horse 42'
    const s = await fresh(write('plain.bento.html', plain))
    await s.p.click('button.bkm-trigger[aria-label="More"]')
    await s.p.getByRole('menuitem', { name: 'Protect with a password…' }).click()
    await s.p.fill('input[aria-label="New password"]', PASSWORD)
    await s.p.fill('input[aria-label="Repeat the password"]', PASSWORD)
    await s.p.getByRole('button', { name: 'Set password' }).click()
    await s.p.waitForFunction(() => !document.querySelector('[role="dialog"]'), null, { timeout: 3000 })
    const sealed = await s.p.evaluate(() => window.bento.file())
    await s.ctx.close()
    const u = await fresh(write('sealed.bento.html', sealed))
    await u.p.fill('input[type="password"]', PASSWORD)
    await u.p.keyboard.press('Enter')
    await u.p.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
    const again = await u.p.evaluate(() => window.bento.file())
    await u.ctx.close()
    const none = [await read(sealed), await read(again)]
    ok([sealed, again].every((x) => /"format":\s*"bento\/enc"/.test(x) && !x.includes('Validate cart')) && none.every((x) => x.hosts === 0 && x.removers === 0),
      `an encrypted drawing has no still, nor after it is opened and saved again (${JSON.stringify(none.map((x) => [x.hosts, x.removers]))})`)
    const asked = [...requests, ...s.requests, ...u.requests], broke = [...errors, ...s.errors, ...u.errors]
    ok(asked.length === 0 && broke.length === 0 && await p.evaluate(() => window.__pwned === undefined), `no request, no page error, and nothing ran (${JSON.stringify([asked, broke])})`)
    await ctx.close()
  }

  // ────────────────────────────────── M. every word, where K does not look
  if (section('M. the audit language elsewhere')) {
    const { ctx, p, requests, errors } = await fresh()
    /** What is on screen under `sel`: how many strings, and those that are
     *  neither wrapped nor the drawing's own, nor a language's own name. */
    const words = (q, sel) => q.evaluate((sel) => {
      const d = window.bento.doc
      const own = new Set((d ? [d.title, ...d.pages.flatMap((pg) => [pg.name, ...pg.shapes.map((x) => x.text)])] : []).filter(Boolean))
      const said = []
      for (const root of document.querySelectorAll(sel)) for (const n of [root, ...root.querySelectorAll('*')]) {
        if (n.closest('svg, .d-lang option') || !n.checkVisibility({ visibilityProperty: true })) continue
        for (const a of ['title', 'aria-label', 'placeholder']) if (n.getAttribute(a)) said.push(n.getAttribute(a))
        for (const c of n.childNodes) if (c.nodeType === 3 && c.data.trim()) said.push(c.data.trim())
      }
      return { n: said.length, bad: said.filter((x) => !x.includes('⟦') && !own.has(x) && x !== '×') }
    }, sel)
    const clean = (w, least) => w.n >= least && w.bad.length === 0
    await p.evaluate(() => window.bento.i18n.setLocale('x-pseudo'))

    const seen = {}
    const card = '.bkd-card'
    const shut = async () => { await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.querySelector('[role="dialog"]'), null, { timeout: 3000 }) }
    const dialog = async (en) => {
      const name = await p.evaluate((en) => window.bento.i18n.t(en), en)
      await p.locator('.d-bar .bkm-trigger').last().click()
      await p.getByRole('menuitem', { name }).click()
      await p.waitForSelector(card)
    }
    await dialog('About bento/draw'); seen.about = await words(p, card); await shut()
    await dialog('Replace from JSON…'); seen.replace = await words(p, card); await shut()
    await dialog('Protect with a password…')
    await p.locator(`${card} .d-primary`).click()
    seen.short = await words(p, card)
    await p.locator(`${card} input`).first().fill('first one')
    await p.locator(`${card} .d-primary`).click()
    seen.differ = await words(p, card)
    const errs = [seen.short.n, seen.differ.n]
    await shut()
    const read = (xml) => p.evaluate((xml) => window.bento.importDrawio(new Blob([xml])).then((x) => !!x), xml)
    const file = (style, v = 'x') => `<mxfile><diagram name="D"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" value="${v}" style="${style}" vertex="1" parent="1"><mxGeometry width="90" height="40" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`
    await read(file('shape=tape;gradientColor=#ff0000;link=x'))
    await p.waitForSelector(`${card} .d-lost`)
    seen.lost = await words(p, card)
    await shut()
    ok(clean(seen.about, 5) && clean(seen.replace, 4) && clean(seen.short, 6) && clean(seen.differ, 6) && clean(seen.lost, 5),
      `every word in the About, Replace, Password (with its errors) and import dialogs goes through t() (${JSON.stringify(seen)}; ${errs})`)

    const toasts = {}
    const toast = async (key, act) => {
      await p.evaluate(() => { document.querySelector('.d-toast').textContent = '' })
      await act()
      await p.waitForFunction(() => document.querySelector('.d-toast').textContent && !document.querySelector('.d-toast').hidden, null, { timeout: 5000 })
      toasts[key] = await words(p, '.d-toast')
    }
    await toast('imported', () => read(file('')))
    await toast('not-drawio', () => read('hello'))
    await toast('damaged', () => read('<mxfile><diagram>'))
    await toast('empty', () => read('<mxfile></mxfile>'))
    await toast('too-big', () => p.evaluate(() => window.bento.importDrawio(new Blob([new Uint8Array(33 * 1024 * 1024)])).then(() => {})))
    await dialog('Protect with a password…')
    for (const i of [0, 1]) await p.locator(`${card} input`).nth(i).fill('correct horse 42')
    await toast('password set', () => p.locator(`${card} .d-primary`).click())
    ok(Object.values(toasts).every((w) => w.n === 1 && w.bad.length === 0), `so do the import and password toasts (${JSON.stringify(toasts)})`)

    const sealed = await p.evaluate(() => window.bento.file())
    const outlineName = await p.evaluate(() => window.bento.i18n.t('Outline: the page as a list'))
    await p.getByRole('button', { name: outlineName, exact: true }).click()
    await p.evaluate(() => window.bento.store.openPage(window.bento.doc.pages[0].id))
    await frames(p)
    await frames(p)
    const full = await words(p, '.d-outline')
    await p.evaluate(() => { window.bento.store.changeDoc(() => { window.bento.doc.pages.push({ id: 'blank', name: 'Blank', shapes: [] }) }); window.bento.store.openPage('blank') })
    await frames(p)
    await frames(p)
    const blank = await words(p, '.d-outline')
    ok(clean(full, 20) && clean(blank, 3), `so does the outline, with shapes and empty (${JSON.stringify([full, blank])})`)

    // the password screen has no picker: it reads what this browser kept
    const f = join(dir, 'audit.bento.html')
    writeFileSync(f, sealed)
    const g = await ctx.newPage()
    g.on('pageerror', (e) => errors.push(e.message))
    await g.addInitScript(() => { try { localStorage.setItem('bento-lang', 'x-pseudo') } catch { /* no storage here: the check below fails */ } })
    await g.goto(pathToFileURL(f).href)
    await g.waitForFunction(() => window.bento?.locked, null, { timeout: 15000 })
    const ask = await words(g, '#app')
    await g.fill('input[type="password"]', 'not the password')
    await g.keyboard.press('Enter')
    await g.waitForFunction(() => document.querySelector('.d-err')?.textContent, null, { timeout: 10000 })
    const wrong = await words(g, '#app')
    ok(clean(ask, 4) && clean(wrong, ask.n + 1), `so does the password screen, and its wrong-password message (${JSON.stringify([ask, wrong])})`)
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ──────────────────────────────────────────────────────── N. phone width
  if (section('N. phone width')) {
    const small = async (w = 390, h = 844, url = SHELL_URL) => {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true })
      const errors = []
      await ctx.route(/^https?:/, (r) => r.abort())
      await ctx.routeWebSocket(/.*/, (ws) => ws.close())
      const p = await ctx.newPage()
      p.on('pageerror', (e) => errors.push(e.message))
      await p.goto(url)
      await p.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
      await frames(p)
      await frames(p)
      return { ctx, p, errors }
    }
    const shapesOf = async (p, shapes) => {
      await p.evaluate((shapes) => {
        const d = JSON.parse(window.bento.serialize())
        d.pages = [{ id: 'p-1', name: 'N', shapes }]
        window.bento.loadDoc(JSON.stringify(d))
      }, shapes)
      await frames(p)
      await frames(p)
    }
    const cam = (p) => p.evaluate(() => ({ ...window.bento.canvas.cam }))
    const kept = async (p) => {
      await p.waitForTimeout(600) // the view is kept 400 ms after it moves
      return p.evaluate(() => JSON.parse(localStorage.getItem(`bento-draw-view-${window.bento.doc.docId}`) ?? '{}').cams ?? {})
    }
    /** What is wrong with the layout now: too small, off screen, or a thing that scrolls sideways. */
    const layout = (p) => p.evaluate(() => {
      const bad = []
      const shown = (n) => n.checkVisibility({ visibilityProperty: true })
      const name = (n) => n.getAttribute('aria-label') || n.textContent.trim() || n.className
      let n44 = 0
      for (const n of document.querySelectorAll('button, select, input, textarea')) {
        if (!shown(n)) continue
        const r = n.getBoundingClientRect()
        const scroller = n.closest('.bkm-menu, .d-props')
        if (r.left < 0 || r.right > innerWidth + 0.5) bad.push(`off screen: ${name(n)}`)
        if (!name(n)) bad.push('a control with no name')
        n44++
        if (n.classList.contains('d-swatch')) {
          n.scrollIntoView({ block: 'nearest' })
          const s = n.getBoundingClientRect(), cx = s.x + s.width / 2, cy = s.y + s.height / 2
          // what a finger anywhere in its 44 px would press
          for (const [dx, dy] of [[0, 0], [-21, 0], [21, 0], [0, -21], [0, 21]]) if (scroller && document.elementFromPoint(cx + dx, cy + dy) !== n) bad.push(`smaller than 44: ${name(n)} at ${dx},${dy}`)
        } else if (r.width < 43.5 || r.height < 43.5) bad.push(`smaller than 44: ${name(n)} ${Math.round(r.width)}x${Math.round(r.height)}`)
      }
      for (const n of document.querySelectorAll('html, body, body *')) {
        if (!shown(n) || n.closest('svg') || n.closest('.d-canvas') || n.matches('input, select, textarea, .d-sr, .d-status')) continue
        if (n.scrollWidth > n.clientWidth + 1 && n.clientWidth && /auto|scroll/.test(getComputedStyle(n).overflowX)) bad.push(`scrolls sideways: ${n.className || n.localName}`)
      }
      if (document.documentElement.scrollWidth > innerWidth) bad.push('the page is wider than the screen')
      return { bar: document.querySelector('.d-bar').offsetHeight, n: n44, bad }
    })

    // the starting view
    for (const w of [360, 390, 430]) {
      const { ctx, p, errors } = await small(w)
      const got = await p.evaluate(() => {
        const root = window.bento.canvas.root.getBoundingClientRect()
        const at = (id) => { const r = [...document.querySelectorAll('.d-item')].find((n) => n.dataset.id === id)?.getBoundingClientRect(); return r && { x: r.x - root.x, y: r.y - root.y, w: r.width } }
        return { frame: at('frame'), check: at('check'), size: document.querySelector('.d-item[data-id="check"] text').getBoundingClientRect().height, depth: window.bento.store.undoDepth, dirty: window.bento.store.dirty }
      })
      const views = await kept(p)
      ok(got.frame.x >= 0 && got.frame.x < 40 && got.frame.y >= 0 && got.frame.y < 60 && near(got.check.w, 152 * 0.8, 1) && got.size >= 9,
        `at ${w} px it opens at the top left, at a size its words can be read (${JSON.stringify(got)})`)
      ok(Object.keys(views).length === 0 && got.depth === 0 && !got.dirty && errors.length === 0, `at ${w} px that view is not kept, and the drawing is not edited (${JSON.stringify(views)})`)
      await ctx.close()
    }
    {
      const { ctx, p, errors } = await small()
      const box = (id, x, y, w = 160, h = 80) => ({ id, kind: 'rect', x, y, w, h, text: id })
      const inView = (p) => p.evaluate(() => {
        const root = window.bento.canvas.root.getBoundingClientRect(), foot = document.querySelector('.d-foot').getBoundingClientRect()
        const b = window.bento.canvas.contentBounds(), c = window.bento.canvas
        const a = c.toScreen({ x: b.x, y: b.y }), z = c.toScreen({ x: b.x + b.w, y: b.y + b.h })
        return { whole: a.x >= 0 && a.y >= 0 && z.x <= root.width && z.y + root.top <= foot.top, z: c.cam.z }
      })
      await shapesOf(p, [box('a', 0, 0), box('b', 40, 200)])
      const little = await inView(p)
      ok(little.whole && little.z === 1, `a drawing that fits is shown whole, at its own size (${JSON.stringify(little)})`)
      await shapesOf(p, [box('far', 3000, 0), box('low', 0, 3000)])
      const first = await rectOf(p, 'far')
      ok(first && first.x >= 0 && first.x + first.w <= 390, `a drawing with nothing in its top left corner opens at its first shape, not on blank paper (${JSON.stringify(first)})`)
      await shapesOf(p, [box('a', 0, 0), box('b', 24_000, 3000)])
      const opened = (await cam(p)).z
      await p.getByRole('button', { name: 'Fit the page (1)' }).click()
      const all = await inView(p)
      await p.getByRole('button', { name: 'Zoom out' }).click()
      const out = (await cam(p)).z
      ok(opened === 0.8 && all.whole && all.z < 0.05 && out <= all.z, `"Fit the page" shows all of a 24,000 px drawing, clear of the bottom bar, and zooming out from there never zooms in (${JSON.stringify([opened, all, out])})`)
      const moved = await kept(p)
      // a tall one, where it is the height that decides
      await shapesOf(p, [box('a', 0, 0), box('b', 0, 3000)])
      await p.getByRole('button', { name: 'Fit the page (1)' }).click()
      const tall = await inView(p)
      ok(tall.whole && tall.z > 0.2, `nor does a tall drawing end up under that bar (${JSON.stringify(tall)})`)
      ok(near(moved['p-1']?.z ?? 0, out, 0.001), `a view the reader chose is kept, as before (${JSON.stringify(moved)})`)
      ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
      await ctx.close()
    }

    // the layout: every width, the longest languages, everything opened
    for (const [w, lang] of [[360, 'en'], [360, 'de'], [360, 'fr'], [360, 'ja'], [390, 'en'], [430, 'pt']]) {
      const { ctx, p, errors } = await small(w, 740)
      await p.evaluate((lang) => window.bento.i18n.setLocale(lang), lang)
      const found = []
      let n = 0
      const look = async (what) => { await frames(p); const l = await layout(p); n += l.n; if (l.bar > 60) l.bad.push(`the bar is ${l.bar} px`); found.push(...l.bad.map((x) => `${what}: ${x}`)) }
      await look('open')
      const menus = await p.locator('.bkm-trigger:visible').count()
      for (let i = 0; i < menus; i++) { await p.locator('.bkm-trigger:visible').nth(i).click(); await look(`menu ${i}`); await p.keyboard.press('Escape') }
      for (const id of ['check', 'e3', 'n1']) {
        await p.evaluate((id) => window.bento.select([id]), id)
        await frames(p)
        if (id === 'check') { await look('selected'); await p.locator('.d-props .d-narrow').click() }
        await look(`style of ${id}`)
      }
      const covers = await p.evaluate(() => document.querySelector('.d-props').offsetHeight / document.querySelector('.d-stage').offsetHeight)
      ok(menus === 4 && n > 60 && found.length === 0 && covers < 0.5, `${w} px, ${lang}: one row, 44 px, on screen, named, nothing sideways, and styling covers under half (${n} controls, ${Math.round(covers * 100)}%; ${JSON.stringify(found.slice(0, 6))})`)
      if (errors.length) ok(false, `no page error (${JSON.stringify(errors)})`)
      await ctx.close()
    }

    // by keyboard alone
    {
      const { ctx, p, errors } = await small()
      p.on('dialog', (d) => void d.accept())
      const focus = () => p.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')
      const walk = []
      await p.locator('.d-title').focus()
      for (let i = 0; i < 6; i++) { walk.push(await focus()); await p.keyboard.press(WEBKIT ? 'Alt+Tab' : 'Tab') }
      // Undo is disabled in a new drawing, so it is not a stop
      ok(isDeepStrictEqual(walk, ['Title', 'Shapes', 'Tools', 'Share', 'Save', 'More']), `Tab walks the bar in the order it is seen (${JSON.stringify(walk)})`)
      const choose = async (menu, row) => {
        await p.locator(`.bkm-trigger[aria-label^="${menu}"]`).focus()
        await p.keyboard.press('ArrowDown')
        const rows = await p.locator('.bkm-open .bkm-item').allTextContents()
        // whichever row the menu opens on, the arrows reach every one
        for (let i = 0; i < rows.length && await p.evaluate(() => document.activeElement.textContent) !== row; i++) await p.keyboard.press('ArrowDown')
        await p.keyboard.press('Enter')
        await frames(p)
        return rows
      }
      const rows = await choose('Tools', 'Pan (H, or hold Space)')
      const pan = await p.evaluate(() => [window.bento.canvas.tool.t, document.querySelector('.bkm-trigger[aria-label="Tools"]').classList.contains('on'), getComputedStyle(document.querySelector('.bkm-trigger[aria-label="Tools"]')).backgroundColor, getComputedStyle(document.querySelector('.bkm-trigger[aria-label="More"]')).backgroundColor])
      ok(rows.length === 12 && ['Pen (P)', 'Highlighter (M)', 'Eraser (X)', 'Lasso select (Shift+V)'].every((r) => rows.includes(r)) && pan[0] === 'pan' && pan[1] && pan[2] !== pan[3], `the tools menu holds the other tools, and shows when one of them is in hand (${JSON.stringify([rows, pan])})`)
      await choose('Tools', 'Outline: the page as a list')
      ok(await p.locator('.d-outline').isVisible(), 'the outline opens from there')
      await choose('Tools', 'Outline: the page as a list')
      const tell = () => p.evaluate(() => [window.bento.doc.pages.map((x) => x.name), window.bento.store.page.name, document.querySelector('.d-pagesel .bkm-trigger').getAttribute('aria-label')])
      await choose('Pages', 'Add a page')
      const added = await tell()
      await choose('Pages', 'Rename this page…')
      await p.keyboard.type('Second')
      await p.keyboard.press('Enter')
      await frames(p)
      const named = await tell()
      await choose('Pages', 'Welcome')
      const went = await tell()
      await choose('Pages', 'Second')
      await choose('Pages', 'Delete this page')
      const gone = await tell()
      ok(added[0].length === 2 && named[0][1] === 'Second' && named[2] === 'Pages: Second' && went[1] === 'Welcome' && gone[0].length === 1 && gone[2] === 'Pages: Welcome',
        `pages are added, renamed, switched and deleted from the pages menu (${JSON.stringify([added, named, went, gone])})`)
      await p.evaluate(() => window.bento.select(['check']))
      await frames(p)
      await p.locator('.d-props .d-narrow').focus()
      const shut = await p.locator('.d-props .d-narrow').getAttribute('aria-expanded')
      await p.keyboard.press('Enter')
      const open = await p.locator('.d-props .d-narrow').getAttribute('aria-expanded')
      await p.locator('.d-swatch[aria-label="Fill: Pink"]').focus()
      await p.keyboard.press('Enter')
      await frames(p)
      const after = await focus()
      ok(shut === 'false' && open === 'true' && after === 'Fill: Pink' && (await item(p, 'check')).fill === '#FFC2D9' && await p.locator('.d-props.open').count() === 1,
        `styling opens by keyboard, says so, and stays open with the focus where it was after a change (${JSON.stringify([shut, open, after])})`)
      ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
      await ctx.close()
    }

    // a wide window is as it was (12 wide-only controls: the 9 of the first slice, ink's Draw, and the Comment tool and Comments panel)
    {
      const { ctx, p } = await fresh()
      const wide = await p.evaluate(() => {
        const seen = (sel) => [...document.querySelectorAll(sel)].filter((n) => n.checkVisibility()).length
        const c = { ...window.bento.canvas.cam }
        window.bento.select(['check'])
        const props = document.querySelector('.d-props').offsetHeight
        window.bento.fit()
        return { narrow: seen('.d-narrow'), wide: seen('.d-wide'), all: document.querySelectorAll('.d-wide').length, save: document.querySelector('.d-primary').innerText, fit: JSON.stringify(c) === JSON.stringify(window.bento.canvas.cam), bar: document.querySelector('.d-bar').offsetHeight, props }
      })
      const views = await kept(p)
      ok(wide.narrow === 0 && wide.wide === wide.all && wide.all === 12 && wide.save === 'Save' && wide.fit && wide.bar === 45 && wide.props < 110 && Object.keys(views).length === 1,
        `at 1440 px there is no phone control, every button is back, and a drawing opens fitted (${JSON.stringify([wide, views])})`)
      await ctx.close()
    }
  }

  // ─────────────────────────────────────────────────────────── O. shapes
  if (section('O. shapes')) {
    const { ctx, p, requests, errors } = await fresh()
    const rows = () => p.locator('.d-shapes .bkm-item').allTextContents()
    const groups = () => p.locator('.d-shapes [role="group"]').evaluateAll((g) => g.map((x) => [x.getAttribute('aria-label'), x.childElementCount]))
    const shapes = p.locator('.d-bar .bkm-trigger').first()
    await shapes.click()
    await p.waitForFunction(() => document.activeElement?.classList.contains('d-find'))
    const all = await groups()
    ok(isDeepStrictEqual(all, [['Basic', 12], ['Flowchart', 17], ['UML', 9], ['Network and cloud', 10]]), `48 shapes in four named groups, and the field has the focus (${JSON.stringify(all)})`)
    await p.keyboard.type('FIRE')
    const one = await rows()
    await p.locator('.d-find').fill('uml')
    const byGroup = await rows()
    await p.locator('.d-find').fill('zzz')
    const none = await p.locator('.d-shapes [role="status"]').textContent()
    ok(isDeepStrictEqual(one, ['Firewall']) && byGroup.length === 9 && none === 'No shape matches.', `it finds by name in any case and by group, and says when nothing matches (${JSON.stringify([one, byGroup.length, none])})`)
    await p.locator('.d-find').fill('cloud')
    await p.keyboard.press('ArrowDown')
    const first = await p.evaluate(() => document.activeElement.textContent)
    await p.keyboard.press('Enter')
    const before = (await items(p)).length
    const d0 = await p.evaluate(() => [window.bento.canvas.tool.kind, document.activeElement === window.bento.canvas.root, window.bento.store.undoDepth])
    await p.keyboard.press('Enter')
    await frames(p)
    const now = await items(p)
    const put = now.at(-1)
    const mid = await p.evaluate((id) => { const n = [...document.querySelectorAll('.d-item')].find((x) => x.dataset.id === id).getBoundingClientRect(), r = window.bento.canvas.root.getBoundingClientRect(); return [n.x + n.width / 2 - r.x - r.width / 2, n.y + n.height / 2 - r.y - r.height / 2] }, put.id)
    ok(first === 'Cloud' && d0[0] === 'cloud' && d0[1] && now.length === before + 1 && put.kind === 'cloud' && mid.every((v) => Math.abs(v) < 12) && await p.evaluate(() => window.bento.store.undoDepth) === d0[2] + 1,
      `by keyboard alone: found, chosen, and placed in the middle of the view in one step (${JSON.stringify([first, d0, put.kind, mid])})`)
    await p.evaluate(() => window.bento.i18n.setLocale('de'))
    await shapes.click()
    await p.locator('.d-find').fill('schluss wolke')
    const no = await rows()
    await p.locator('.d-find').fill('wolke')
    const de = await rows()
    // only the English name says this: Sprechblase, under Grundformen
    await p.locator('.d-find').fill('speech')
    const both = await rows()
    ok(no.length === 0 && isDeepStrictEqual(de, ['Wolke']) && isDeepStrictEqual(both, ['Sprechblase']), `it finds in the reader's language, and still in English (${JSON.stringify([de, both])})`)
    await p.keyboard.press('Escape')
    await p.evaluate(() => window.bento.i18n.setLocale('en'))

    // every new kind: drawn, saved, opened again, in the still and in the export
    const NEW = ['trapezoid', 'star', 'callout', 'blockarrow', 'documents', 'offpage', 'preparation', 'manualop', 'display', 'storeddata', 'internal', 'umlclass', 'entity', 'package',
      'component', 'node', 'actor', 'usecase', 'note', 'endstate', 'cloud', 'internet', 'server', 'computer', 'phone', 'netrouter', 'firewall', 'balancer', 'queue', 'bucket']
    await p.evaluate((kinds) => {
      const d = JSON.parse(window.bento.serialize())
      d.pages = [{ id: 'p-1', name: 'O', shapes: [...kinds.map((kind, i) => ({ id: kind, kind, x: (i % 6) * 240, y: Math.floor(i / 6) * 200, w: 160, h: 120, text: `t${i}`, ...(i % 2 ? {} : { rot: 30 }) })),
        { id: 'e', kind: 'edge', from: { el: 'star', side: 'bottom' }, to: { el: 'cloud' } }] }]
      window.bento.loadDoc(JSON.stringify(d))
    }, NEW)
    await frames(p)
    await frames(p)
    const drawn = await p.evaluate(() => [...document.querySelectorAll('.d-world .d-item')].filter((n) => n.dataset.id !== 'e').map((n) => [n.dataset.id, n.querySelector('path').getAttribute('d'), n.querySelector('path').getBoundingClientRect().width]))
    const plain = drawn.filter(([, d]) => d === 'M0 0H160V120H0Z').map(([id]) => id)
    const turned = await rectOf(p, 'trapezoid'), upright = await rectOf(p, 'star')
    ok(drawn.length === 30 && plain.length === 0 && drawn.every((x) => x[2] > 20) && turned.h > upright.h * 1.2, `all 30 are drawn as themselves, and turn (${JSON.stringify([plain, turned, upright])})`)
    const saved = await p.evaluate(() => window.bento.file())
    const want = await p.evaluate(() => JSON.stringify(window.bento.doc.pages))
    const file = join(dir, 'shapes.bento.html')
    writeFileSync(file, saved)
    const q = await fresh(pathToFileURL(file).href)
    const still = /<div data-bento-preview[\s\S]*?<script data-bento-preview/.exec(saved)?.[0] ?? ''
    const svg = await p.evaluate(() => window.bento.exportSvg())
    const inBoth = drawn.filter(([, d]) => still.includes(d) && svg.includes(d)).length
    ok(await q.p.evaluate(() => JSON.stringify(window.bento.doc.pages)) === want && inBoth === 30, `they are saved and opened unchanged, and all 30 are in the still and the SVG (${inBoth})`)
    const png = await p.evaluate(async (svg) => {
      const img = new Image()
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = 600
      c.height = Math.round((600 * img.naturalHeight) / img.naturalWidth)
      const g = c.getContext('2d')
      g.drawImage(img, 0, 0, c.width, c.height)
      const px = g.getImageData(0, 0, c.width, c.height).data
      // nothing is behind the shapes, so what is solid is the shapes
      let solid = 0
      for (let i = 3; i < px.length; i += 4) if (px[i] > 200) solid++
      return { type: c.toDataURL('image/png').slice(0, 14), covered: solid / (px.length / 4) }
    }, svg)
    ok(png.type === 'data:image/png' && png.covered > 0.2 && png.covered < 0.7, `the SVG becomes a PNG in the browser (${JSON.stringify(png)})`)
    ok([...requests, ...q.requests].length === 0 && [...errors, ...q.errors].length === 0, `no request and no page error (${JSON.stringify([requests, errors, q.errors])})`)
    await q.ctx.close()
    await ctx.close()
  }

  // ───────────────────────────────────────────────────── S. quick-connect
  if (section('S. quick-connect')) {
    const { ctx, p, requests, errors } = await fresh()
    const box = (id, x, y, more = {}) => ({ id, kind: 'rect', x, y, w: 120, h: 80, text: id, ...more })
    const link = (id, a, b) => ({ id, kind: 'edge', from: { el: a, x: 0, y: 0 }, to: { el: b, x: 0, y: 0 } })
    const put = async (q, shapes, sel = ['a']) => {
      await q.evaluate((shapes) => {
        const d = JSON.parse(window.bento.serialize())
        d.pages = [{ id: 'p-1', name: 'S', shapes }]
        window.bento.loadDoc(JSON.stringify(d))
      }, shapes)
      await frames(q); await frames(q)
      await q.evaluate((sel) => { window.bento.canvas.setCamera({ x: -300, y: -300, z: 1 }); window.bento.select(sel); window.bento.canvas.root.focus() }, sel)
      await frames(q)
    }
    /** The quick arrows on screen, top, right, bottom, left, in viewport px. */
    const arrows = (q) => q.evaluate(() => [...document.querySelectorAll('.d-overlay .d-h-quick')].map((c) => { const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, r: r.width / 2 } }))
    /** arrow `i`, or a point off the canvas when there is none, so a build
     *  without arrows fails the rows below instead of stopping the run */
    const arrow = (list, i) => list[i] ?? { x: 2, y: 2, r: 0 }
    const state = (q) => q.evaluate(() => ({ depth: window.bento.store.undoDepth, sel: [...window.bento.store.selection], editing: document.activeElement?.classList.contains('d-edit') ?? false, live: document.querySelector('.d-sr')?.textContent ?? '' }))
    const fresh2 = (all, before) => all.filter((x) => !before.some((b) => b.id === x.id))
    const shapeOf = (list) => list.find((x) => x.kind !== 'edge')
    const edgeOf = (list) => list.find((x) => x.kind === 'edge')

    // pressing the right arrow: a copy 80 px to the right, joined, one step,
    // with its label open for typing; what the hover previewed is where it lands
    await put(p, [box('a', 0, 0, { fill: '#FFE08A', sw: 3 })])
    const four = await arrows(p)
    const s0 = await state(p)
    await p.mouse.move(arrow(four, 1).x, arrow(four, 1).y)
    await frames(p)
    const ghost = await p.evaluate(() => { const g = document.querySelector('.d-overlay .d-quick-ghost')?.getBoundingClientRect(); return g ? { x: g.x, y: g.y, w: g.width, h: g.height } : null })
    const want = await toClient(p, { x: 200, y: 0 })
    await p.mouse.down(); await p.mouse.up()
    await frames(p)
    const all1 = await items(p)
    const made = fresh2(all1, [{ id: 'a' }])
    const c = shapeOf(made), e = edgeOf(made)
    const s1 = await state(p)
    const onScreen = c ? await rectOf(p, c.id) : null
    ok(four.length === 4 && !!ghost && near(ghost.x, want.x, 2) && near(ghost.y, want.y, 2) && near(ghost.w, 120, 2),
      `a selected shape shows four arrows, and hovering one outlines where its copy will go (${JSON.stringify([four.length, ghost, want])})`)
    ok(made.length === 2 && c?.kind === 'rect' && c.x === 200 && c.y === 0 && c.w === 120 && c.h === 80 && c.fill === '#FFE08A' && c.sw === 3 && c.text === undefined
      && !!onScreen && near(onScreen.x, want.x, 2) && near(onScreen.w, 120, 2),
      `pressing the right arrow adds a copy of the same kind, size and look, 80 px to the right, drawn there (${JSON.stringify([c, onScreen])})`)
    ok(e?.from.el === 'a' && e.from.side === 'right' && e.to.el === c?.id && e.to.side === 'left' && e.route === undefined,
      `joined by an elbow connector from the right side to the copy's left (${JSON.stringify(e)})`)
    ok(s1.depth === s0.depth + 1 && isDeepStrictEqual(s1.sel, [c?.id]) && s1.editing,
      `as one undo step, with the copy selected and its label open for typing (${JSON.stringify([s0.depth, s1])})`)
    await p.keyboard.press('Escape')
    await p.keyboard.press('Control+z')
    await frames(p)
    const undone = await items(p)
    ok(undone.length === 1 && undone[0].id === 'a', `one undo takes the copy and its connector away together (${undone.map((x) => x.id)})`)

    // Ctrl+arrow does the same; a second one that way stacks beside the first
    await p.evaluate(() => { window.bento.select(['a']); window.bento.canvas.root.focus() })
    await frames(p)
    await p.keyboard.press('Control+ArrowDown')
    await frames(p)
    const k1 = await state(p)
    await p.keyboard.type('Two')
    await p.keyboard.press('Escape')
    await p.evaluate(() => { window.bento.select(['a']); window.bento.canvas.root.focus() })
    await frames(p)
    await p.keyboard.press('Control+ArrowDown')
    await frames(p)
    await p.keyboard.press('Escape')
    const all2 = await items(p)
    const downs = all2.filter((x) => x.kind === 'rect' && x.id !== 'a')
    const downEdges = all2.filter((x) => x.kind === 'edge')
    ok(k1.editing && downs.length === 2 && downs[0].x === 0 && downs[0].y === 160 && downs[0].text === 'Two' && downs[1].x === 160 && downs[1].y === 160
      && downEdges.length === 2 && downEdges.every((x) => x.from.el === 'a' && x.from.side === 'bottom' && x.to.side === 'top'),
      `Ctrl+Down adds a joined copy below, label open; a second one goes beside the first, not on it (${JSON.stringify(downs.map((x) => [x.x, x.y, x.text]))})`)

    // a spot taken by an unrelated shape is skipped
    await put(p, [box('a', 0, 0), box('x', 210, 10, { w: 40, h: 40 })])
    await p.keyboard.press('Control+ArrowRight')
    await frames(p)
    await p.keyboard.press('Escape')
    const skip = shapeOf(fresh2(await items(p), [{ id: 'a' }, { id: 'x' }]))
    ok(skip?.x === 400 && skip.y === 0, `a spot another shape is in is skipped: the copy goes one step further (${JSON.stringify(skip && [skip.x, skip.y])})`)

    // Alt+arrow walks the connections, says where it is, and moves nothing
    await put(p, [box('a', 0, 0), box('b', 400, 0), box('c', 0, 240), link('e1', 'a', 'b'), link('e2', 'c', 'a')])
    const before = await items(p)
    const w0 = (await state(p)).depth
    await p.keyboard.press('Alt+ArrowRight')
    await frames(p)
    const w1 = await state(p)
    await p.keyboard.press('Alt+ArrowLeft')
    await frames(p)
    const w2 = await state(p)
    await p.keyboard.press('Alt+ArrowDown')
    await frames(p)
    const w3 = await state(p)
    await p.keyboard.press('Alt+ArrowUp')
    await p.keyboard.press('Alt+ArrowUp')
    await frames(p)
    const w4 = await state(p)
    ok(isDeepStrictEqual(w1.sel, ['b']) && /^b, Rectangle/.test(w1.live) && isDeepStrictEqual(w2.sel, ['a']) && isDeepStrictEqual(w3.sel, ['c']) && isDeepStrictEqual(w4.sel, ['a']),
      `Alt+arrow walks to the joined shape that way, either way round, and announces it (${JSON.stringify([w1.sel, w1.live, w2.sel, w3.sel, w4.sel])})`)
    await p.keyboard.press('Alt+ArrowUp')
    await frames(p)
    const w5 = await state(p)
    ok(isDeepStrictEqual(w5.sel, ['a']) && w5.live === 'Nothing is connected that way' && w5.depth === w0 && isDeepStrictEqual(await items(p), before),
      `with nothing joined that way it says so; walking never moves or records anything (${JSON.stringify(w5)})`)

    // pulled from an arrow: onto a shape, a connector only; onto empty paper,
    // a copy there; either is one step
    await put(p, [box('a', 0, 0), box('b', 400, 0)])
    const pull = await arrows(p)
    const d0 = (await state(p)).depth
    await drag(p, arrow(pull, 1), await midOf(p, 'b'), 8)
    const onto = fresh2(await items(p), [{ id: 'a' }, { id: 'b' }])
    await p.evaluate(() => { window.bento.select(['a']); window.bento.canvas.root.focus() })
    await frames(p)
    const pull2 = await arrows(p)
    await drag(p, arrow(pull2, 2), await toClient(p, { x: 61, y: 337 }), 8)
    await frames(p)
    // let go there, it asks what to add (section AN): the first offer is the
    // source's own kind, focused
    await p.keyboard.press('Enter')
    await frames(p)
    const all3 = await items(p)
    const dropped = fresh2(all3, [{ id: 'a' }, { id: 'b' }, ...onto])
    const dc = shapeOf(dropped), de = edgeOf(dropped)
    const d1 = (await state(p)).depth
    await p.keyboard.press('Escape')
    ok(onto.length === 1 && onto[0].kind === 'edge' && onto[0].from.el === 'a' && onto[0].to.el === 'b',
      `pulled onto another shape, an arrow draws a connector to it and adds no shape (${JSON.stringify(onto)})`)
    ok(dropped.length === 2 && dc?.x === 0 && dc.y === 296 && de?.from.el === 'a' && de.from.side === 'bottom' && de.to.el === dc.id && de.to.side === 'top' && d1 === d0 + 2,
      `pulled onto empty paper and its own kind chosen, it adds a copy centred where it was let go, on the grid, joined, as one step (${JSON.stringify([dc && [dc.x, dc.y], de, d1 - d0])})`)

    // a shape turned a quarter: the arrow drawn below it adds the copy below,
    // joined from the shape's own side that faces down; Ctrl+Right joins from
    // the side that faces right (its own top)
    await put(p, [box('a', 0, 0, { rot: 90 })])
    const turnedArrows = await arrows(p)
    const lowest = turnedArrows.reduce((m, x) => (x.y > m.y ? x : m), arrow(turnedArrows, 0))
    await p.mouse.move(lowest.x, lowest.y)
    await frames(p)
    await p.mouse.down(); await p.mouse.up()
    await frames(p)
    await p.keyboard.press('Escape')
    const tMade = fresh2(await items(p), [{ id: 'a' }])
    const tc = shapeOf(tMade), te = edgeOf(tMade)
    await put(p, [box('a', 0, 0, { rot: 90 })])
    await p.keyboard.press('Control+ArrowRight')
    await frames(p)
    await p.keyboard.press('Escape')
    const kMade = fresh2(await items(p), [{ id: 'a' }])
    const kc = shapeOf(kMade), ke = edgeOf(kMade)
    ok(turnedArrows.length === 4 && tc?.x === 0 && tc.y === 180 && te?.from.side === 'right' && te.to.side === 'top'
      && kc?.x === 180 && kc.y === 0 && ke?.from.side === 'top' && ke.to.side === 'left',
      `on a shape turned a quarter, the arrow drawn below adds the copy below, and Ctrl+Right joins from the side that faces right (${JSON.stringify([tc && [tc.x, tc.y], te?.from.side, kc && [kc.x, kc.y], ke?.from.side])})`)

    // Ctrl+arrow in the middle of dragging a shape adds nothing and records
    // nothing: the half-moved shape is not written into a quick step
    await put(p, [box('a', 0, 0)])
    const md0 = (await state(p)).depth
    const am = await midOf(p, 'a')
    await p.mouse.move(am.x, am.y); await p.mouse.down()
    await p.mouse.move(am.x + 40, am.y + 40, { steps: 4 })
    await p.keyboard.press('Control+ArrowRight')
    await frames(p)
    const midDrag = (await items(p)).length
    await p.keyboard.press('Escape')
    await p.mouse.up()
    await frames(p)
    const md1 = await state(p)
    const back = await item(p, 'a')
    ok(midDrag === 1 && (await items(p)).length === 1 && md1.depth === md0 && back?.x === 0 && back.y === 0,
      `Ctrl+arrow while a shape is being dragged adds nothing, and Escape still puts the shape back unrecorded (${JSON.stringify([midDrag, md1.depth - md0, back && [back.x, back.y]])})`)

    // what may not grow a copy: a locked shape, a frame, a drawing that is read-only
    await put(p, [box('a', 0, 0, { locked: true }), { id: 'f', kind: 'frame', x: 300, y: 0, w: 300, h: 200 }])
    const lockedArrows = (await arrows(p)).length
    await p.keyboard.press('Control+ArrowRight')
    await frames(p)
    await p.evaluate(() => { window.bento.select(['f']); window.bento.canvas.root.focus() })
    await frames(p)
    const frameArrows = (await arrows(p)).length
    const frameDots = await p.evaluate(() => document.querySelectorAll('.d-overlay .d-h-connect').length)
    await p.keyboard.press('Control+ArrowRight')
    await frames(p)
    const n2 = (await items(p)).length
    await put(p, [box('a', 0, 0)])
    await p.evaluate(() => { window.bento.store.doc.readonly = true })
    const roFile = join(dir, 'quick-readonly.bento.html')
    writeFileSync(roFile, await p.evaluate(() => window.bento.file()))
    const ro = await fresh(pathToFileURL(roFile).href)
    await ro.p.evaluate(() => { window.bento.canvas.setCamera({ x: -300, y: -300, z: 1 }); window.bento.select(['a']); window.bento.canvas.root.focus() })
    await frames(ro.p)
    const m = await midOf(ro.p, 'a')
    await ro.p.mouse.move(m.x, m.y)
    await frames(ro.p)
    const roArrows = (await arrows(ro.p)).length
    await ro.p.keyboard.press('Control+ArrowRight')
    await frames(ro.p)
    const roItems = (await items(ro.p)).length
    const roOn = await ro.p.evaluate(() => window.bento.store.readOnly)
    ok(lockedArrows === 0 && frameArrows === 0 && frameDots === 4 && n2 === 2 && roOn && roArrows === 0 && roItems === 1,
      `a locked shape, a frame (which keeps its connect dots) and a read-only drawing show no arrows, and Ctrl+arrow adds nothing (${JSON.stringify([lockedArrows, frameArrows, frameDots, n2, roOn, roArrows, roItems])})`)
    await ro.ctx.close()

    // a finger reaches an arrow from further away than a mouse does
    const t = await (async () => {
      const tctx = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true })
      await tctx.route(/^https?:/, (r) => r.abort())
      const tp = await tctx.newPage()
      const terr = []
      tp.on('pageerror', (er) => terr.push(er.message))
      await tp.goto(SHELL_URL)
      await tp.waitForFunction(() => window.bento?.doc)
      await put(tp, [box('a', 0, 0)])
      const ar = await arrows(tp)
      // a mouse 18 px past the right arrow is on empty paper
      await tp.mouse.click(arrow(ar, 1).x + 18, arrow(ar, 1).y)
      await frames(tp)
      const byMouse = (await items(tp)).length
      await tp.evaluate(() => { window.bento.select(['a']); window.bento.canvas.root.focus() })
      await frames(tp)
      const ar2 = await arrows(tp)
      await tp.touchscreen.tap(arrow(ar2, 1).x + 18, arrow(ar2, 1).y)
      await frames(tp)
      const tapped = fresh2(await items(tp), [{ id: 'a' }])
      const r = { byMouse, radius: arrow(ar2, 1).r, tapped: tapped.map((x) => x.kind), at: shapeOf(tapped) && [shapeOf(tapped).x, shapeOf(tapped).y], terr }
      await tctx.close()
      return r
    })()
    ok(t.byMouse === 1 && t.radius >= 9.5 && isDeepStrictEqual(t.tapped.sort(), ['edge', 'rect']) && isDeepStrictEqual(t.at, [200, 0]) && t.terr.length === 0,
      `on a touch screen the arrows are larger, and a tap 18 px off one still adds the copy, where a mouse click there does not (${JSON.stringify(t)})`)

    // the copy's words sit where the source's do: an Enter pressed out of
    // habit on its already open label does not start it with an empty line
    await put(p, [box('a', 0, 0, { text: 'Step' })])
    await p.keyboard.press('Control+ArrowRight')
    await frames(p)
    await p.keyboard.press('Enter')
    await p.keyboard.type('Step')
    await p.keyboard.press('Escape')
    await frames(p)
    const lab = await p.evaluate(() => window.bento.store.page.shapes.filter((x) => x.kind === 'rect').map((x) => {
      const n = [...document.querySelectorAll('.d-world .d-item')].find((d) => d.dataset.id === x.id)
      const box = n.getBoundingClientRect(), tx = n.querySelector('text')?.getBoundingClientRect()
      return { text: x.text, dy: tx ? tx.y - box.y : null, h: tx?.height ?? null }
    }))
    ok(lab.length === 2 && lab[1].text === 'Step' && lab[0].dy !== null && lab[1].dy !== null && near(lab[0].dy, lab[1].dy, 0.5) && near(lab[0].h, lab[1].h, 0.5),
      `a copy's label is drawn where its source's is, an Enter on the open label notwithstanding (${JSON.stringify(lab)})`)

    // with nothing selected, Alt/Ctrl+Left/Right on the canvas or the bare
    // page are still the drawing's, never the browser's Back; in a field
    // they are the field's
    await put(p, [box('a', 0, 0)], [])
    const prevented = await p.evaluate(() => {
      const fire = (at, init) => { const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }); at.dispatchEvent(ev); return ev.defaultPrevented }
      const root = window.bento.canvas.root
      root.focus()
      // the canvas's own handler keeps them, read as the event leaves the
      // canvas: before the window's guard in main.ts can mask it
      let left = null
      const leave = (ev) => { left = ev.defaultPrevented }
      root.parentElement.addEventListener('keydown', leave)
      const onCanvas = [['ArrowLeft', 'altKey'], ['ArrowRight', 'altKey'], ['ArrowLeft', 'ctrlKey'], ['ArrowLeft', 'metaKey']].map(([key, m]) => { left = null; return fire(root, { key, [m]: true }) && left === true })
      root.parentElement.removeEventListener('keydown', leave)
      root.blur()
      const onBody = [document.activeElement === document.body, fire(document.body, { key: 'ArrowLeft', altKey: true }), fire(document.body, { key: 'ArrowRight', metaKey: true })]
      const field = document.createElement('input')
      document.body.append(field)
      field.focus()
      const inField = fire(field, { key: 'ArrowLeft', altKey: true }) || fire(field, { key: 'ArrowLeft', ctrlKey: true })
      field.remove()
      root.focus()
      return { onCanvas, onBody, inField, sel: window.bento.store.selection.size, n: window.bento.store.page.shapes.length }
    })
    ok(prevented.onCanvas.every(Boolean) && prevented.onBody.every(Boolean) && !prevented.inField && prevented.sel === 0 && prevented.n === 1,
      `with nothing selected, Alt+Left/Right and Ctrl/Cmd+Left/Right are kept from the browser on the canvas and the bare page, and left alone in a text field (${JSON.stringify(prevented)})`)

    // on a phone, a copy that would land past the screen's edge is brought
    // into view: the least pan, zoom kept, the copy and its label clear of
    // the edges and of the bottom bar
    const ph = await (async () => {
      const pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
      await pctx.route(/^https?:/, (r) => r.abort())
      const pp = await pctx.newPage()
      const perr = []
      pp.on('pageerror', (er) => perr.push(er.message))
      await pp.goto(SHELL_URL)
      await pp.waitForFunction(() => window.bento?.doc)
      await put(pp, [box('a', 0, 0)])
      // the source at the right of the screen, a copy below would be under the bar
      await pp.evaluate(() => { const r = window.bento.canvas.root.getBoundingClientRect(); window.bento.canvas.setCamera({ x: -(r.width - 140), y: -(r.height - 200), z: 1 }) })
      await frames(pp)
      const before = await pp.evaluate(() => ({ ...window.bento.canvas.cam }))
      const ar = await arrows(pp)
      await pp.touchscreen.tap(arrow(ar, 1).x, arrow(ar, 1).y)
      await frames(pp)
      const right = await pp.evaluate(() => {
        const c = window.bento.canvas, root = c.root.getBoundingClientRect(), foot = document.querySelector('.d-foot')?.getBoundingClientRect()
        const id = [...window.bento.store.selection][0]
        const r = [...document.querySelectorAll('.d-world .d-item')].find((n) => n.dataset.id === id)?.getBoundingClientRect()
        const ta = document.querySelector('.d-edit')?.getBoundingClientRect()
        return { id, root: { l: root.left, r: root.right, t: root.top }, footTop: foot?.top ?? root.bottom, shape: r && { l: r.left, r: r.right, t: r.top, b: r.bottom }, ta: ta && { l: ta.left, r: ta.right, t: ta.top, b: ta.bottom }, z: c.cam.z, cam: { ...c.cam } }
      })
      await pp.keyboard.press('Escape')
      await pp.evaluate(() => { window.bento.select(['a']); window.bento.canvas.root.focus() })
      await frames(pp)
      await pp.keyboard.press('Control+ArrowDown')
      await frames(pp)
      const down = await pp.evaluate(() => {
        const c = window.bento.canvas, foot = document.querySelector('.d-foot')?.getBoundingClientRect(), root = c.root.getBoundingClientRect()
        const id = [...window.bento.store.selection][0]
        const r = [...document.querySelectorAll('.d-world .d-item')].find((n) => n.dataset.id === id)?.getBoundingClientRect()
        const ta = document.querySelector('.d-edit')?.getBoundingClientRect()
        return { footTop: foot?.top ?? root.bottom, shape: r && { t: r.top, b: r.bottom }, ta: ta && { t: ta.top, b: ta.bottom }, z: c.cam.z }
      })
      await pctx.close()
      return { before, right, down, perr }
    })()
    const inside = (b, o) => !!b && b.l >= o.root.l + 15 && b.r <= o.root.r - 15 && b.t >= o.root.t + 15 && b.b <= o.footTop
    ok(!!ph.right.shape && inside(ph.right.shape, ph.right) && inside(ph.right.ta, ph.right) && ph.right.z === ph.before.z
      && ph.right.shape.r >= ph.right.root.r - 16 - 12 && ph.right.cam.y === ph.before.y,
      `at 390 px, a copy that would land past the right edge is panned into view, with its label, 16 px in, by the least move and at the same zoom (${JSON.stringify(ph.right)})`)
    ok(!!ph.down.shape && ph.down.shape.b <= ph.down.footTop - 8 && !!ph.down.ta && ph.down.ta.b <= ph.down.footTop && ph.down.z === ph.before.z && ph.perr.length === 0,
      `at 390 px, a copy below the bottom bar is panned up clear of it, label and all (${JSON.stringify(ph.down)})`)

    ok(requests.length === 0 && errors.length === 0 && ro.requests.length === 0 && ro.errors.length === 0, `no request and no page error (${JSON.stringify([errors, ro.errors])})`)
    await ctx.close()
  }

  // ─────────────────────────────────────────── AN. drag out to create
  if (section('AN. drag out to create')) {
    const { ctx, p, requests, errors } = await fresh()
    const put = async (q, shapes, sel = ['a']) => {
      await q.evaluate((shapes) => {
        const d = JSON.parse(window.bento.serialize())
        d.pages = [{ id: 'p-1', name: 'AN', shapes }]
        window.bento.loadDoc(JSON.stringify(d))
      }, shapes)
      await frames(q); await frames(q)
      await q.evaluate((sel) => { window.bento.canvas.setCamera({ x: -300, y: -300, z: 1 }); window.bento.select(sel); window.bento.canvas.root.focus() }, sel)
      await frames(q)
    }
    const box = (id, x, y, more = {}) => ({ id, kind: 'rect', x, y, w: 120, h: 80, text: id, ...more })
    const arrows = (q) => q.evaluate(() => [...document.querySelectorAll('.d-overlay .d-h-quick')].map((c) => { const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }))
    // a build without arrows fails the rows below instead of stopping the run
    const arrow = (list, i) => list[i] ?? { x: 2, y: 2 }
    /** What is on screen and in the model while the picker may be open. */
    const look = (q) => q.evaluate(() => {
      const pick = document.querySelector('.d-pick')
      const r = pick?.getBoundingClientRect()
      const g = document.querySelector('.d-overlay .d-quick-ghost')?.getBoundingClientRect()
      const at = document.activeElement
      return {
        pick: r ? { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width } : null,
        kinds: [...document.querySelectorAll('.d-pick-btn')].map((b) => b.dataset.kind),
        names: [...document.querySelectorAll('.d-pick-btn')].map((b) => b.getAttribute('aria-label')),
        sizes: [...document.querySelectorAll('.d-pick-btn')].map((b) => { const q = b.getBoundingClientRect(); return [q.width, q.height] }),
        focused: at?.classList.contains('d-pick-btn') ? at.dataset.kind : at === window.bento.canvas.root ? 'canvas' : at?.tagName ?? null,
        caption: document.querySelector('.d-pick-cap')?.textContent ?? null,
        ghost: g ? { x: g.x + g.width / 2, y: g.y + g.height / 2, w: g.width, h: g.height } : null,
        line: !!document.querySelector('.d-overlay .d-ghost'),
        lineRight: document.querySelector('.d-overlay .d-ghost')?.getBoundingClientRect().right ?? null,
        depth: window.bento.store.undoDepth,
        n: window.bento.store.page.shapes.length,
        sel: [...window.bento.store.selection],
        editing: at?.classList.contains('d-edit') ?? false,
      }
    })
    /** Pull the right arrow of the selected shape to page point `to`. */
    const pullTo = async (q, to) => { const ar = await arrows(q); await drag(q, arrow(ar, 1), await toClient(q, to), 8); await frames(q) }

    // let go on empty paper: a picker at the drop point, nothing added yet
    await p.evaluate(() => { try { localStorage.removeItem('bento-draw-recent-kinds') } catch { /* the row below says */ } })
    await put(p, [box('a', 0, 0)])
    const l0 = await look(p)
    const dropAt = { x: 400, y: 40 }
    await pullTo(p, dropAt)
    const l1 = await look(p)
    const dropPx = await toClient(p, dropAt)
    ok(!!l1.pick && near((l1.pick.l + l1.pick.r) / 2, dropPx.x, 2) && l1.pick.t > dropPx.y && l1.pick.t < dropPx.y + 120,
      `pulled onto empty paper, an arrow opens a picker centred under the drop point (${JSON.stringify([l1.pick, dropPx])})`)
    ok(isDeepStrictEqual(l1.kinds, ['rect', 'decision', 'terminator', 'ellipse', 'sticky', 'data', 'document', 'round']) && l1.focused === 'rect' && l1.caption === 'Rectangle',
      `it offers the source's kind first, focused, then the flowchart's steps (${JSON.stringify([l1.kinds, l1.focused, l1.caption])})`)
    ok(l1.n === l0.n && l1.depth === l0.depth && l1.line && !!l1.ghost && near(l1.ghost.x, dropPx.x, 5) && near(l1.ghost.y, dropPx.y, 5) && near(l1.lineRight, l1.ghost.x - l1.ghost.w / 2, 2),
      `while it is open nothing is added or recorded; the shape to be is outlined at the drop point and the connector drawn to its near side (${JSON.stringify([l1.n, l1.depth - l0.depth, l1.lineRight, l1.ghost])})`)

    // the keyboard chooses: Right to Decision (its outline previewed), Enter
    await p.keyboard.press('ArrowRight')
    await frames(p)
    const l2 = await look(p)
    await p.keyboard.press('Enter')
    await frames(p)
    const l3 = await look(p)
    const all = await items(p)
    const dec = all.find((x) => x.kind === 'decision')
    const de = all.find((x) => x.kind === 'edge')
    const decPx = dec ? await rectOf(p, dec.id) : null
    ok(l2.focused === 'decision' && l2.caption === 'Decision' && !!l2.ghost && near(l2.ghost.w, 150, 1) && near(l2.ghost.h, 100, 1) && near(l2.lineRight, l2.ghost.x - 75, 2) && l2.n === l0.n,
      `an arrow key moves to Decision and the outline becomes a decision's size, still adding nothing (${JSON.stringify([l2.focused, l2.ghost])})`)
    ok(!l3.pick && !!dec && dec.x === 328 && dec.y === -8 && dec.w === 150 && dec.h === 100 && dec.fill === undefined && dec.text === undefined
      && !!decPx && near(decPx.x + decPx.w / 2, dropPx.x, 5) && near(decPx.y + decPx.h / 2, dropPx.y, 5),
      `Enter adds a decision of its own default size, centred at the drop point on the grid, drawn there (${JSON.stringify([dec, decPx])})`)
    ok(de?.from.el === 'a' && de.from.side === 'right' && de.to.el === dec?.id && de.to.side === 'left' && de.route === undefined,
      `joined from the side the arrow was on to the decision's side that faces it, glued at both ends (${JSON.stringify(de)})`)
    ok(l3.depth === l0.depth + 1 && isDeepStrictEqual(l3.sel, [dec?.id]) && l3.editing,
      `as one undo step, the decision selected with its label open (${JSON.stringify([l3.depth - l0.depth, l3.sel, l3.editing])})`)
    await p.keyboard.press('Escape')
    await p.keyboard.press('Control+z')
    await frames(p)
    const undone = await items(p)
    ok(undone.length === 1 && undone[0].id === 'a', `one undo takes the decision and its connector away together (${undone.map((x) => x.id)})`)

    // Escape cancels: nothing added, nothing recorded, the canvas focused;
    // so do Ctrl+Z and a press elsewhere, and the arrow press is unchanged
    await put(p, [box('a', 0, 0)])
    const before = await items(p)
    const c0 = await look(p)
    await pullTo(p, dropAt)
    const c1 = await look(p)
    await p.keyboard.press('Escape')
    await frames(p)
    const c2 = await look(p)
    await p.evaluate(() => { window.bento.select(['a']); window.bento.canvas.root.focus() })
    await frames(p)
    await pullTo(p, dropAt)
    const c3 = await look(p)
    await p.keyboard.press('Control+z')
    await frames(p)
    const c4 = await look(p)
    await p.evaluate(() => { window.bento.select(['a']); window.bento.canvas.root.focus() })
    await frames(p)
    await pullTo(p, dropAt)
    const c5 = await look(p)
    const far = await toClient(p, { x: 200, y: 300 })
    await p.mouse.click(far.x, far.y)
    await frames(p)
    const c6 = await look(p)
    ok(!!c1.pick && !c2.pick && !c2.line && !c2.ghost && c2.focused === 'canvas' && c2.depth === c0.depth && isDeepStrictEqual(await items(p), before),
      `Escape closes it, takes the pending connector away and adds and records nothing; the canvas has the focus (${JSON.stringify([!!c1.pick, c2])})`)
    ok(!!c3.pick && !c4.pick && c4.depth === c0.depth && !!c5.pick && !c6.pick && !c6.line && c6.depth === c0.depth && c6.n === before.length,
      `Ctrl+Z and a press elsewhere close it the same way, undoing nothing (${JSON.stringify([!!c3.pick, c4.depth - c0.depth, !!c5.pick, !!c6.pick, c6.n])})`)
    await p.evaluate(() => { window.bento.select(['a']); window.bento.canvas.root.focus() })
    await frames(p)
    const ar = await arrows(p)
    await p.mouse.move(arrow(ar, 1).x, arrow(ar, 1).y)
    await frames(p)
    await p.mouse.down(); await p.mouse.up()
    await frames(p)
    const k1 = await look(p)
    const copy = (await items(p)).find((x) => x.kind === 'rect' && x.id !== 'a')
    await p.keyboard.press('Escape')
    ok(!k1.pick && copy?.x === 200 && copy.y === 0 && k1.depth === c0.depth + 1,
      `a plain press on an arrow still adds the same-kind copy at once, with no picker (${JSON.stringify([!!k1.pick, copy && [copy.x, copy.y]])})`)

    // while it is open, cut and paste leave the drawing alone, and Alt+Left
    // and Ctrl+Right are kept from the browser (its Back), as on the canvas
    await put(p, [box('a', 0, 0), box('b', 0, 300)], ['b'])
    await p.keyboard.press('Control+c')
    await p.evaluate(() => { window.__keys = []; addEventListener('keydown', (e) => window.__keys.push(e), true) })
    await p.evaluate(() => { window.bento.select(['a']); window.bento.canvas.root.focus() })
    await frames(p)
    const v0 = await look(p)
    await pullTo(p, dropAt)
    await p.keyboard.press('Control+v')
    await p.keyboard.press('Control+x')
    await p.keyboard.press('Alt+ArrowLeft')
    await p.keyboard.press('Control+ArrowRight')
    await frames(p)
    const v1 = await look(p)
    const kept0 = await p.evaluate(() => window.__keys.filter((e) => e.key === 'ArrowLeft' || e.key === 'ArrowRight').map((e) => e.defaultPrevented))
    await p.keyboard.press('Escape')
    await frames(p)
    ok(!!v1.pick && v1.n === v0.n && v1.depth === v0.depth && isDeepStrictEqual(kept0, [true, true]) && (await items(p)).length === 2,
      `with it open, Ctrl+V and Ctrl+X add and take nothing, and Alt+Left and Ctrl+Right are not the browser's Back (${JSON.stringify([!!v1.pick, v1.n - v0.n, v1.depth - v0.depth, kept0])})`)

    // a digit chooses; the choices are remembered for this viewer, newest
    // first, across a reload, and never written into the drawing
    await put(p, [box('a', 0, 0)])
    await pullTo(p, dropAt)
    const d1 = await look(p)
    await p.keyboard.press('5')
    await frames(p)
    const sticky = (await items(p)).find((x) => x.kind === 'sticky')
    await p.keyboard.press('Escape')
    await p.reload()
    await p.waitForFunction(() => window.bento?.doc)
    await put(p, [box('a', 0, 0, { kind: 'process', w: 150, h: 72 })])
    await pullTo(p, dropAt)
    const r1 = await look(p)
    await p.keyboard.press('Escape')
    const kept = await p.evaluate(async () => ({ stored: localStorage.getItem('bento-draw-recent-kinds'), doc: window.bento.serialize(), file: await window.bento.file() }))
    const block = blockOf(kept.file) ?? ''
    ok(d1.kinds[1] === 'decision' && d1.kinds[4] === 'sticky' && sticky?.w === 160 && sticky.h === 160,
      `a digit chooses: 5 adds a sticky note, of a note's size (${JSON.stringify([d1.kinds, sticky && [sticky.w, sticky.h]])})`)
    ok(isDeepStrictEqual(r1.kinds.slice(0, 4), ['process', 'sticky', 'decision', 'rect']) && r1.kinds.length === 8 && new Set(r1.kinds).size === 8,
      `after a reload the picker offers the source's kind, then the last choices newest first, then the rest, once each (${JSON.stringify(r1.kinds)})`)
    ok(kept.stored === '["sticky","decision"]' && !/recent/i.test(kept.doc) && !/recent/i.test(block) && block.length > 0,
      `the choices are kept in this browser, never in the drawing or its file (${JSON.stringify([kept.stored, block.length])})`)

    // a kind this build does not know: offered first as "this shape", copied
    // as it is; its name from the file is never put into the picker
    await put(p, [box('a', 0, 0, { kind: '<img src=x onerror="window.__pwned=1">' })])
    await pullTo(p, dropAt)
    const u1 = await look(p)
    const odd = await p.evaluate(() => ({ img: document.querySelectorAll('.d-pick img, .d-pick [onerror]').length, html: document.querySelector('.d-pick')?.innerHTML.includes('onerror') ?? false }))
    await p.keyboard.press('Enter')
    await frames(p)
    const u2 = (await items(p)).filter((x) => x.kind !== 'edge' && x.id !== 'a')
    await p.keyboard.press('Escape')
    ok(u1.names[0] === 'Same as this shape' && u1.kinds[0] === '' && odd.img === 0 && !odd.html && u2.length === 1 && u2[0].kind === '<img src=x onerror="window.__pwned=1">' && (await p.evaluate(() => window.__pwned)) === undefined,
      `a kind this build does not know is offered as "Same as this shape" and copied as it is; nothing in the picker comes from the file (${JSON.stringify([u1.names[0], odd, u2.map((x) => x.kind)])})`)

    // at 390 px: let go near the right edge and low, the picker stays on
    // screen and clear of the bottom bar, its buttons 44 px, a tap chooses
    const ph = await (async () => {
      const pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
      await pctx.route(/^https?:/, (r) => r.abort())
      const pp = await pctx.newPage()
      const perr = []
      pp.on('pageerror', (er) => perr.push(er.message))
      await pp.goto(SHELL_URL)
      await pp.waitForFunction(() => window.bento?.doc)
      await put(pp, [box('a', 0, 0)])
      await pp.evaluate(() => window.bento.canvas.setCamera({ x: -40, y: -120, z: 1 }))
      await frames(pp)
      const edge = await pp.evaluate(() => { const c = window.bento.canvas, r = c.root.getBoundingClientRect(); return c.toPage(r.right - 12, r.bottom - 90) })
      await pullTo(pp, edge)
      const l = await look(pp)
      const frame = await pp.evaluate(() => { const r = window.bento.canvas.root.getBoundingClientRect(); const f = document.querySelector('.d-foot')?.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, foot: f?.top ?? r.bottom, vw: innerWidth, sw: document.documentElement.scrollWidth } })
      const third = await pp.evaluate(() => { const b = document.querySelectorAll('.d-pick-btn')[2]?.getBoundingClientRect(); return b ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : { x: 1, y: 1 } })
      await pp.touchscreen.tap(third.x, third.y)
      await frames(pp)
      const after = await look(pp)
      const made = (await items(pp)).find((x) => x.kind === 'terminator')
      await pctx.close()
      return { l, frame, after, made: made && { w: made.w, h: made.h }, perr }
    })()
    const pk = ph.l.pick
    ok(!!pk && pk.l >= ph.frame.l + 7 && pk.r <= ph.frame.r - 7 && pk.t >= ph.frame.t && pk.b <= ph.frame.foot && ph.frame.sw <= ph.frame.vw
      && ph.l.sizes.length === 8 && ph.l.sizes.every(([w, h]) => w >= 44 && h >= 44),
      `at 390 px the picker is kept on screen, clear of the bottom bar, with 44 px buttons (${JSON.stringify([pk, ph.frame, ph.l.sizes[0]])})`)
    ok(!ph.after.pick && isDeepStrictEqual(ph.made, { w: 150, h: 60 }) && ph.after.editing && ph.perr.length === 0,
      `a tap on one adds that kind, its label open (${JSON.stringify([ph.made, ph.after.editing, ph.perr])})`)

    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }

  // ─────────────────────────────────────────────────────────── P. router
  if (section('P. router')) {
    const { ctx, p, requests, errors } = await fresh()
    const put = async (q, router, shapes) => {
      await q.evaluate(([router, shapes]) => {
        const d = JSON.parse(window.bento.serialize())
        d.router = router
        d.pages = [{ id: 'p-1', name: 'P', shapes }]
        window.bento.loadDoc(JSON.stringify(d))
      }, [router, shapes])
      await frames(q)
      await frames(q)
    }
    const line = (q, id) => q.evaluate((id) => window.bento.canvas.routeOf(window.bento.store.page.shapes.find((e) => e.id === id)).d, id)
    /** The path on screen, which is what a person sees. */
    const seen = (q, id) => q.evaluate((id) => [...document.querySelectorAll('.d-item')].find((n) => n.dataset.id === id)?.querySelector('path').getAttribute('d'), id)
    const state = (q) => q.evaluate(() => ({ router: window.bento.doc.router, depth: window.bento.store.undoDepth, ro: window.bento.store.readOnly }))

    const kept = JSON.parse(readFileSync(new URL('./lib/draw-golden-routes.json', import.meta.url), 'utf8'))
    const moved = []
    let n = 0
    for (const g of GOLDEN) {
      await put(p, 2, g.shapes)
      const got = await p.evaluate(() => window.bento.store.page.shapes.filter((e) => e.kind === 'edge').map((e) => { const { d, flat, da, db, label } = window.bento.canvas.routeOf(e); return [e.id, { d, flat, da, db, label }] }))
      for (const [id, q] of got) { n++; if (!isDeepStrictEqual(q, kept[`${g.name} / ${id}`])) moved.push(`${g.name} / ${id}`) }
    }
    ok(n === Object.keys(kept).length && n >= 40 && moved.length === 0, `${n} golden routes are exactly the same in ${ENGINE} ${browser.version()} (moved: ${JSON.stringify(moved.slice(0, 4))})`)

    const box = (id, x, y, more = {}) => ({ id, kind: 'rect', x, y, w: 120, h: 80, text: id, ...more })
    const board = [box('a', 0, 0), box('b', 600, 0), box('x', 300, -60, { h: 200 }), { id: 'e', kind: 'edge', from: { el: 'a', x: 0, y: 0 }, to: { el: 'b', x: 0, y: 0 } }]
    const STRAIGHT = 'M 120 40 L 600 40'

    // a drawing that has rule set 1
    const starter = await (async () => { const a = await fresh(); const r = (await state(a.p)).router; await a.ctx.close(); return r })()
    await put(p, 1, board)
    const menu = async (q) => { await q.locator('.d-bar .bkm-trigger').last().click(); const rows = await q.locator('.bkm-open .bkm-item').allTextContents(); return rows }
    const file1 = join(dir, 'rules1.bento.html')
    writeFileSync(file1, await p.evaluate(() => window.bento.file()))
    const o = await fresh(pathToFileURL(file1).href)
    const first = [await seen(o.p, 'e'), (await state(o.p)).router]
    await o.p.evaluate(() => { window.bento.select(['b']); window.bento.canvas.nudge(8, 0); window.bento.store.undo() })
    const back = JSON.parse(blockOf(await o.p.evaluate(() => window.bento.file())))
    ok(starter === 2 && first[0] === STRAIGHT && first[1] === 1 && back.router === 1 && await seen(o.p, 'e') === STRAIGHT && back.pages[0].shapes.length === 4,
      `a new drawing has rule set 2; one with rule set 1 keeps it and its line, opened, edited and saved (${JSON.stringify([starter, first, back.router])})`)

    // asked for, by keyboard
    const before = await o.p.evaluate(() => JSON.stringify(window.bento.doc.pages))
    const d0 = (await state(o.p)).depth
    const choose = async () => {
      await o.p.locator('.d-bar .bkm-trigger').last().focus()
      await o.p.keyboard.press('ArrowDown')
      // (integration: the More menu holds every branch's rows, more than 20)
      for (let i = 0; i < 80 && await o.p.evaluate(() => document.activeElement.textContent) !== 'Re-route the connectors…'; i++) await o.p.keyboard.press('ArrowDown')
      await o.p.keyboard.press('Enter')
      await o.p.waitForSelector('[role="dialog"]')
    }
    await choose()
    const says = await o.p.locator('[role="dialog"]').innerText()
    await o.p.keyboard.press('Escape')
    const no = await state(o.p)
    await choose()
    await o.p.locator('[role="dialog"]').getByRole('button', { name: 'Re-route', exact: true }).focus()
    await o.p.keyboard.press('Enter')
    await frames(o.p)
    const yes = await state(o.p)
    const round = await seen(o.p, 'e')
    const gone = (await menu(o.p)).includes('Re-route the connectors…')
    await o.p.keyboard.press('Escape')
    await o.p.evaluate(() => window.bento.canvas.root.focus())
    await o.p.keyboard.press('ControlOrMeta+z')
    await frames(o.p)
    const un = [await state(o.p), await seen(o.p, 'e')]
    await o.p.keyboard.press('ControlOrMeta+Shift+z')
    await frames(o.p)
    const re = [await state(o.p), await seen(o.p, 'e')]
    ok(/read-only/.test(says) && no.router === 1 && no.depth === d0 && yes.router === 2 && yes.depth === d0 + 1 && round !== STRAIGHT && !gone
      && un[0].router === 1 && un[1] === STRAIGHT && re[0].router === 2 && re[1] === round && await o.p.evaluate(() => JSON.stringify(window.bento.doc.pages)) === before,
      `re-routing says what older versions do, does nothing until agreed to, is one step that undo and redo carry, and changes no shape or connector (${JSON.stringify([no, yes, round, un, re[0]])})`)
    const html = await o.p.evaluate(() => window.bento.file())
    const still = /<div data-bento-preview[\s\S]*?<script data-bento-preview/.exec(html)?.[0] ?? ''
    ok(still.includes(round) && (await o.p.evaluate(() => window.bento.exportSvg())).includes(round) && JSON.parse(blockOf(html)).router === 2, 'the still and the SVG draw the same line as the canvas, and it is saved')
    await o.ctx.close()

    // dragged into the way: the line gives way during the drag, the document does not
    await put(p, 2, [box('a', 0, 0), box('b', 600, 0), box('x', 300, 260), { id: 'e', kind: 'edge', from: { el: 'a', x: 0, y: 0 }, to: { el: 'b', x: 0, y: 0 } }])
    await p.evaluate(() => window.bento.canvas.setCamera({ x: -200, y: -300, z: 1 }))
    await frames(p)
    const edge0 = await p.evaluate(() => JSON.stringify(window.bento.store.page.shapes.find((e) => e.id === 'e')))
    const at0 = await line(p, 'e')
    const m = await midOf(p, 'x')
    const dd = (await state(p)).depth
    await p.mouse.move(m.x, m.y)
    await p.mouse.down()
    await p.mouse.move(m.x, m.y - 250, { steps: 5 })
    const during = [await seen(p, 'e'), (await state(p)).depth, await p.evaluate(() => JSON.stringify(window.bento.store.page.shapes.find((e) => e.id === 'e')))]
    await p.keyboard.press('Escape')
    await frames(p)
    const put0 = await seen(p, 'e')
    await p.mouse.up()
    await p.mouse.move(m.x, m.y)
    await p.mouse.down()
    await p.mouse.move(m.x, m.y - 250, { steps: 5 })
    await p.mouse.up()
    await frames(p)
    const after = [await seen(p, 'e'), (await state(p)).depth]
    await p.evaluate(() => { window.bento.select(['x']); window.bento.canvas.deleteSelection() })
    await frames(p)
    const deleted = await seen(p, 'e')
    ok(at0 === STRAIGHT && during[0] !== STRAIGHT && during[1] === dd && during[2] === edge0 && put0 === STRAIGHT && after[0] === during[0] && after[1] === dd + 1 && deleted === STRAIGHT,
      `a shape dragged across a line it is not joined to moves the line at once; Escape and deleting it put the line back; the connector itself never changes (${JSON.stringify([at0, during[0], put0, after, deleted])})`)

    // turned shapes have their dots, and a connector made from one is glued
    const turned = [box('a', 0, 0, { rot: 30 }), box('b', 400, 0)]
    const dots = () => p.evaluate(() => [...document.querySelectorAll('.d-h-connect')].map((c) => [+c.getAttribute('cx'), +c.getAttribute('cy')]))
    await put(p, 1, turned)
    await p.evaluate(() => window.bento.select(['a']))
    await frames(p)
    const none = await dots()
    await put(p, 2, turned)
    await p.evaluate(() => { window.bento.canvas.setCamera({ x: -300, y: -300, z: 1 }); window.bento.select(['a']); window.bento.canvas.root.focus() })
    await frames(p)
    const four = await dots()
    const right = await p.evaluate(() => { const c = document.querySelectorAll('.d-h-connect')[1].getBoundingClientRect(); return { x: c.x + c.width / 2, y: c.y + c.height / 2 } })
    await drag(p, right, await midOf(p, 'b'), 8)
    const made = (await items(p)).find((e) => e.kind === 'edge')
    // the middle of its right side, turned by 30 degrees about (60, 40)
    const start = made && (await line(p, made.id)).split(' ').slice(1, 3).map(Number)
    ok(none.length === 0 && four.length === 4 && near(four[1][0], 300 + 60 + 76 * Math.cos(Math.PI / 6), 0.6) && near(four[1][1], 300 + 40 + 76 * Math.sin(Math.PI / 6), 0.6)
      && made?.from.el === 'a' && made.from.side === 'right' && made.to.el === 'b' && near(start[0], 60 + 60 * Math.cos(Math.PI / 6), 0.02) && near(start[1], 40 + 60 * Math.sin(Math.PI / 6), 0.02),
      `a turned shape has its four dots under rule set 2, where its sides are, and a line from one starts on that side (${JSON.stringify([none.length, four, made?.from, start])})`)

    // the lock: every way a newer build's drawing could come in
    const newer = await p.evaluate(() => { const d = JSON.parse(window.bento.serialize()); d.router = 3; d.title = 'From later'; return JSON.stringify(d) })
    const open = await p.evaluate(() => JSON.stringify(window.bento.doc))
    const depth0 = (await state(p)).depth
    await p.locator('.d-bar .bkm-trigger').last().click()
    await p.getByRole('menuitem', { name: 'Replace from JSON…' }).click()
    await p.locator('[role="dialog"] textarea').fill(newer)
    await p.locator('[role="dialog"]').getByRole('button', { name: 'Replace', exact: true }).click()
    // a dialog that took it has closed, and says nothing
    const told = await p.evaluate(() => document.querySelector('[role="dialog"] .d-err')?.textContent ?? '')
    await p.keyboard.press('Escape')
    const threw = await p.evaluate((j) => { try { window.bento.loadDoc(j); return 'took it' } catch (e) { return e.message } }, newer)
    const s1 = await state(p)
    ok(/newer bento\/draw/.test(told) && /newer/.test(threw) && await p.evaluate(() => JSON.stringify(window.bento.doc)) === open && s1.depth === depth0 && !s1.ro,
      `Replace from JSON and bento.loadDoc refuse it, say why, and change nothing (${JSON.stringify([told, threw, s1])})`)
    const file3 = join(dir, 'rules3.bento.html')
    const own = await p.evaluate(() => window.bento.file())
    writeFileSync(file3, own.replace(blockOf(own), () => `\n${newer.replace(/</g, '\\u003c')}\n`))
    const l = await fresh(pathToFileURL(file3).href)
    const locked = await state(l.p)
    await l.p.evaluate(() => { window.bento.select(['a']); window.bento.canvas.nudge(40, 0) })
    const same = JSON.parse(blockOf(await l.p.evaluate(() => window.bento.file())))
    ok(locked.ro && locked.router === 3 && same.router === 3 && same.pages[0].shapes[0].x === 0 && /newer/.test(await l.p.locator('.d-status').textContent()), `opened as a file it is shown, locked (${JSON.stringify(locked)})`)
    await l.ctx.close()

    // a copy this browser kept: ours is offered, a newer build's is not, and opening the file does not delete it
    const file0 = join(dir, 'kept.bento.html')
    writeFileSync(file0, own)
    const k = await fresh(pathToFileURL(file0).href)
    await k.p.evaluate(() => { window.bento.store.changeDoc(() => { window.bento.doc.title = 'Kept title' }) })
    const record = async (q, set, docId) => q.evaluate(async ([id, set]) => {
      for (const { name } of await indexedDB.databases()) {
        const db = await new Promise((r, j) => { const o = indexedDB.open(name); o.onsuccess = () => r(o.result); o.onerror = () => j(o.error) })
        try {
          if (!db.objectStoreNames.contains('recovery')) continue
          const st = db.transaction('recovery', set ? 'readwrite' : 'readonly').objectStore('recovery')
          const ask = (r) => new Promise((y, z) => { r.onsuccess = () => y(r.result); r.onerror = () => z(r.error) })
          const row = await ask(st.get(id))
          if (!row) continue
          if (set) { const d = JSON.parse(row.json); d.router = set; row.json = JSON.stringify(d); await ask(st.put(row)) }
          return JSON.parse(row.json).router
        } finally { db.close() }
      }
      return null
    }, [docId ?? await q.evaluate(() => window.bento.doc.docId), set])
    let wrote = null
    for (let i = 0; i < 40 && wrote === null; i++) { await k.p.waitForTimeout(200); wrote = await record(k.p) }
    // The tab that made the copy is closed first, as a person closes it: two
    // open tabs of one file are live with each other (section X), so the
    // reopened tab would simply receive the edit and have nothing to offer.
    // The copy is read and changed from a tab on another drawing.
    const kid = await k.p.evaluate(() => window.bento.doc.docId)
    const helper = await k.ctx.newPage()
    await helper.goto(SHELL_URL)
    await helper.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
    await k.p.close({ runBeforeUnload: false })
    const offered = async () => {
      const q = await k.ctx.newPage()
      await q.goto(pathToFileURL(file0).href)
      await q.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
      const shown = await q.waitForSelector('.d-note', { timeout: 1500 }).then(() => true, () => false)
      if (shown) { await q.locator('.d-note').getByRole('button', { name: 'Restore' }).click(); await frames(q) }
      const t = await q.evaluate(() => [window.bento.doc.title, window.bento.doc.router])
      const there = await record(q)
      await q.close({ runBeforeUnload: false })
      return [shown, ...t, there]
    }
    const ours = await offered()
    const changed = await record(helper, 3, kid)
    const theirs = await offered()
    ok(wrote === 2 && ours[0] && ours[1] === 'Kept title' && changed === 3 && !theirs[0] && theirs[1] !== 'Kept title' && theirs[2] === 2 && theirs[3] === 3,
      `a kept copy of ours is offered and restores; a newer build's is not offered, and not thrown away by opening the file (${JSON.stringify([wrote, ours, changed, theirs])})`)
    ok([...requests, ...o.requests, ...l.requests, ...k.requests].length === 0 && [...errors, ...o.errors, ...l.errors, ...k.errors].length === 0, `no request and no page error (${JSON.stringify([errors, o.errors, l.errors, k.errors])})`)
    await k.ctx.close()
    await ctx.close()
  }

  // ───────────────────────────────────────────────────────────── Q. the Format panel
  if (section('Q. the Format panel')) {
    const { ctx, p, errors, requests } = await fresh()
    const depthQ = () => p.evaluate(() => window.bento.store.undoDepth)
    const panel = p.locator('.d-format')
    const heads = () => p.evaluate(() => [...document.querySelectorAll('.d-format .d-section')].map((n) => n.textContent))
    const field = (name) => panel.getByRole('textbox', { name, exact: true })
    const none = await heads()
    await p.evaluate(() => { window.bento.select(['check']); window.bento.canvas.root.focus() })
    await frames(p)
    const one = await heads()
    const floating = await p.evaluate(() => { const n = document.querySelector('.d-props'); return !!n && !n.hidden && n.offsetHeight > 0 })
    ok(none.includes('Page') && none.includes('View') && one.join() === 'Arrange,Fill,Outline,Text' && !floating && await field('Position from the left').inputValue() === '96',
      `the panel shows the page with nothing selected and the shape's sections with one, and no style bar floats over the drawing (${JSON.stringify([none, one, floating])})`)

    // typed sizes resize what is drawn, as one undo step
    const r0 = await rectOf(p, 'check')
    const d0 = await depthQ()
    await field('Width').fill('304')
    await field('Width').press('Enter')
    await frames(p)
    const r1 = await rectOf(p, 'check')
    const z = await p.evaluate(() => window.bento.canvas.cam.z)
    ok((await item(p, 'check')).w === 304 && near(r1.w - r0.w, 152 * z) && near(r1.x, r0.x) && await depthQ() === d0 + 1,
      `W in the panel sets the width, and the drawn shape is that much wider (${JSON.stringify([r0, r1, z])})`)
    await p.keyboard.press('ControlOrMeta+z')
    await frames(p)
    ok((await item(p, 'check')).w === 152 && near((await rectOf(p, 'check')).w, r0.w), 'one undo puts the width back')

    // a scrub of the X label is one step, and keeps the pointer for the whole drag
    const lab = await panel.locator('.d-mini', { hasText: 'X' }).first().locator('.d-scrub').boundingBox()
    const d1 = await depthQ()
    await drag(p, { x: lab.x + lab.width / 2, y: lab.y + lab.height / 2 }, { x: lab.x + lab.width / 2 + 40, y: lab.y + lab.height / 2 }, 8)
    const moved = await item(p, 'check')
    const r2 = await rectOf(p, 'check')
    ok(moved.x === 136 && near(r2.x - r0.x, 40 * z) && await depthQ() === d1 + 1 && await field('Position from the left').inputValue() === '136',
      `dragging the X label moves the shape all the way, in one undo step (${JSON.stringify([moved.x, r2.x - r0.x, await depthQ() - d1])})`)
    await p.keyboard.press('ControlOrMeta+z')
    await frames(p)
    ok((await item(p, 'check')).x === 96, 'and one undo puts it back')

    // colours: a swatch sets one; the kind's own colour is no key at all
    await panel.getByRole('button', { name: 'Fill: Pink', exact: true }).click()
    await frames(p)
    const pink = (await item(p, 'check')).fill
    await panel.getByRole('button', { name: 'Fill: Grey', exact: true }).click()
    await frames(p)
    const plain = await item(p, 'check')
    ok(pink === '#FFC2D9' && !('fill' in plain), `a fill swatch sets the fill, and choosing the kind's own colour leaves no fill key in the file (${JSON.stringify([pink, plain.fill])})`)
    await panel.getByRole('button', { name: 'Bold', exact: true }).click()
    await frames(p)
    ok((await item(p, 'check')).bold === true && await panel.getByRole('button', { name: 'Bold', exact: true }).getAttribute('aria-pressed') === 'true', 'Bold sets bold and shows it pressed')

    // a field that reads Mixed: an arrow key steps every item from its own
    // value, as one undo step for the run of presses; it never flattens them
    await p.evaluate(() => {
      const { store } = window.bento
      store.change(() => { const g = (id) => store.page.shapes.find((x) => x.id === id); Object.assign(g('check'), { size: 20, sw: 4, rot: 10 }); Object.assign(g('pay'), { size: 32, sw: 7, rot: 40 }) })
      window.bento.select(['check', 'pay'])
    })
    await p.waitForTimeout(750) // past the coalescing window
    const trio = async () => (await Promise.all(['check', 'pay'].map((id) => item(p, id)))).map((x) => [x.size, x.sw, x.rot])
    const mix0 = await depthQ()
    const steps = []
    for (const name of ['Text size', 'Line weight', 'Rotation']) {
      await field(name).focus()
      const ph = await field(name).getAttribute('placeholder')
      await p.keyboard.press('ArrowUp'); await frames(p)
      await p.keyboard.press('ArrowUp'); await frames(p)
      await p.keyboard.press('ArrowDown'); await frames(p)
      steps.push([ph, await trio()])
    }
    const mix1 = await depthQ()
    ok(steps.every(([ph]) => ph === 'Mixed') && JSON.stringify(steps[2][1]) === '[[21,5,11],[33,8,41]]' && mix1 === mix0 + 3,
      `an arrow key in a Mixed field steps each shape from its own size, weight and turn (${JSON.stringify([steps, mix0, mix1])})`)
    for (let i = 0; i < 4; i++) await p.evaluate(() => window.bento.store.undo())
    await frames(p)

    // a connector: the route is one choice of three
    await p.evaluate(() => window.bento.select(['e3']))
    await frames(p)
    const eh = await heads()
    await panel.getByRole('radio', { name: 'Curve', exact: true }).click()
    await frames(p)
    const curved = (await item(p, 'e3')).route
    await panel.getByRole('radio', { name: 'Elbow', exact: true }).click()
    await frames(p)
    const elbow = await item(p, 'e3')
    ok(eh.includes('Connector') && !eh.includes('Fill') && curved === 'curve' && !('route' in elbow),
      `a connector shows its own sections, and its route is chosen there; elbow, the default, is no key (${JSON.stringify([eh, curved, elbow.route])})`)

    // shutting the panel gives the drawing the room
    const c0 = await p.evaluate(() => window.bento.canvas.root.getBoundingClientRect().width)
    await p.locator('.bkp-toggle').click()
    await p.waitForTimeout(300)
    const c1 = await p.evaluate(() => window.bento.canvas.root.getBoundingClientRect().width)
    ok(c1 - c0 > 200, `the panel's chevron shuts it and the canvas widens by its width (${c0} → ${c1})`)
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ──────────────────────────── T. the right-click menu, the palette, the sheet
  if (section('T. commands: the menu, the palette, the sheet, lock')) {
    const { ctx, p, requests, errors } = await fresh()
    // a build without the feature fails a row here rather than stopping the rig
    try {
      const menuRows = () => p.evaluate(() => [...document.querySelectorAll('.d-ctx-root .d-ctx-item')].map((b) => b.dataset.cmd ?? b.querySelector('.d-ctx-text').textContent))
      const menuOpen = () => p.evaluate(() => document.querySelectorAll('.d-ctx').length)
      const sel = () => p.evaluate(() => [...window.bento.store.selection])
      const cam = () => p.evaluate(() => ({ ...window.bento.canvas.cam }))
      // Empty paper nearest `want`: the point itself when it is still paper.
      // Integration (draw-format-panel, draw-find-minimap): the Format panel
      // now takes the window's end edge and the minimap its lower corner, so
      // the fixed points this section was written with can land on them.
      const paperAt = (want) => p.evaluate((want) => {
        const c = window.bento.canvas, root = c.root, r = root.getBoundingClientRect()
        const shapes = window.bento.store.page.shapes.filter((s) => 'w' in s)
        const free = (x, y) => {
          if (x < r.left + 40 || x > r.right - 40 || y < r.top + 40 || y > r.bottom - 40) return false
          for (const [dx, dy] of [[0, 0], [-140, -70], [-20, -10]]) {
            const e = document.elementFromPoint(x + dx, y + dy)
            if (!e || !root.contains(e) || e.closest('.d-item')) return false
          }
          const q = c.toPage(x, y), pad = 48 / c.cam.z
          return !shapes.some((s) => q.x > s.x - pad && q.x < s.x + s.w + pad && q.y > s.y - pad && q.y < s.y + s.h + pad)
        }
        if (free(want.x, want.y)) return want
        let best = null, bd = Infinity
        for (let y = r.top + 40; y <= r.bottom - 40; y += 10) for (let x = r.left + 40; x <= r.right - 40; x += 10) {
          const d = Math.hypot(x - want.x, y - want.y)
          if (d < bd && free(x, y)) { best = { x, y }; bd = d }
        }
        return best ?? want
      }, want)
      const clickRow = async (cmd) => {
        const r = await p.evaluate((cmd) => { const b = document.querySelector(`.d-ctx [data-cmd="${cmd}"]`); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 } }, cmd)
        if (!r) return false
        await p.mouse.click(r.x, r.y)
        await frames(p)
        return true
      }

      // a right-click on a shape: it is selected, and the menu is a shape's
      let check = await midOf(p, 'check')
      await p.mouse.click(check.x, check.y, { button: 'right' })
      await frames(p)
      const rows = await menuRows()
      ok(JSON.stringify(await sel()) === '["check"]' && JSON.stringify(rows) === JSON.stringify(['edit-label', 'Change shape', 'cut', 'copy', 'paste', 'duplicate', 'Arrange', 'front', 'back', 'lock', 'fit-selection', 'delete']),
        `a right-click on a shape selects it and opens a shape's menu (${JSON.stringify(rows)})`)
      const n0 = (await items(p)).length
      const depth0 = await p.evaluate(() => window.bento.store.undoDepth)
      ok(await clickRow('duplicate'), 'its Duplicate row is pressed')
      const after = await items(p)
      const copy = after.find((x) => !['check'].includes(x.id) && x.text === 'Validate cart')
      ok(after.length === n0 + 1 && !!copy && (await sel())[0] === copy.id && await menuOpen() === 0 && await p.evaluate(() => window.bento.store.undoDepth) === depth0 + 1,
        `it made one copy, selected it, in one undo step, and the menu closed (${after.length - n0} new)`)
      await p.keyboard.press('Control+z')
      await frames(p)

      // a right-drag pans and opens nothing
      const c0 = await cam()
      const rd = await paperAt({ x: 1200, y: 760 })
      await p.mouse.move(rd.x, rd.y)
      await p.mouse.down({ button: 'right' })
      for (let i = 1; i <= 6; i++) await p.mouse.move(rd.x - i * 20, rd.y - i * 10)
      await p.mouse.up({ button: 'right' })
      await frames(p)
      const c1 = await cam()
      ok(c1.x > c0.x + 50 && await menuOpen() === 0, `a right-drag pans the canvas and opens no menu (${c0.x} → ${c1.x})`)

      // on empty paper: the paper's menu, and Add here puts a shape where it was opened
      const spot = await paperAt({ x: 1180, y: 720 })
      const page = await p.evaluate((s) => window.bento.canvas.toPage(s.x, s.y), spot)
      await p.mouse.click(spot.x, spot.y, { button: 'right' })
      await frames(p)
      const paper = await menuRows()
      ok(paper[0] === 'paste' && paper.includes('select-all') && paper.includes('fit') && paper.includes('shortcuts') && (await sel()).length === 0,
        `a right-click on empty paper clears the selection and opens the paper's menu (${JSON.stringify(paper)})`)
      const sub = await p.evaluate(() => { const b = document.querySelector('.d-ctx-root [aria-haspopup="menu"]'); const r = b?.getBoundingClientRect(); return r ? { x: r.x + 30, y: r.y + r.height / 2 } : { x: 1, y: 1 } })
      await p.mouse.move(sub.x, sub.y)
      await frames(p)
      ok(await clickRow('add-ellipse'), 'Add here › Ellipse is reached by pointing')
      const made = (await items(p)).find((x) => x.kind === 'ellipse')
      ok(!!made && Math.abs(made.x + made.w / 2 - page.x) <= 8 && Math.abs(made.y + made.h / 2 - page.y) <= 8 && (await sel())[0] === made.id,
        `the ellipse is centred where the menu was opened (${made && [made.x + made.w / 2, made.y + made.h / 2]} vs ${[Math.round(page.x), Math.round(page.y)]})`)
      await p.keyboard.press('Delete')

      // on a connector: its route and tips, by keyboard inside the menu
      const e5 = await toClient(p, { x: 544, y: 364 })
      await p.mouse.click(e5.x, e5.y, { button: 'right' })
      await frames(p)
      const erows = await menuRows()
      ok(JSON.stringify(await sel()) === '["e5"]' && erows.includes('Route') && erows.includes('End tip') && erows.at(-1) === 'delete', `a right-click on a connector opens a connector's menu (${JSON.stringify(erows)})`)
      await p.evaluate(() => [...document.querySelectorAll('.d-ctx-root .d-ctx-item')].find((b) => b.textContent.startsWith('Route'))?.focus())
      await p.keyboard.press('ArrowRight')
      await frames(p)
      const radios = await p.evaluate(() => [...document.querySelectorAll('.d-ctx[data-level="1"] [role="menuitemradio"]')].map((b) => `${b.dataset.cmd}:${b.getAttribute('aria-checked')}`))
      const focused = await p.evaluate(() => document.activeElement?.dataset.cmd)
      ok(JSON.stringify(radios) === JSON.stringify(['route-elbow:true', 'route-straight:false', 'route-curve:false']) && focused === 'route-elbow',
        `→ opens the Route submenu at its first row, Elbow marked as the route (${JSON.stringify(radios)}, focus ${focused})`)
      await p.keyboard.press('ArrowDown')
      await p.keyboard.press('Enter')
      await frames(p)
      ok((await item(p, 'e5')).route === 'straight' && await menuOpen() === 0, 'the arrows and Enter choose Straight, and the menu closes')
      ok(await p.evaluate(() => document.activeElement === window.bento.canvas.root), 'the focus is back on the canvas')

      // the keyboard: Shift+F10 opens the selection's menu at the selection
      await p.evaluate(() => window.bento.select(['pay']))
      await p.evaluate(() => window.bento.canvas.root.focus())
      await p.keyboard.press('Shift+F10')
      await frames(p)
      const kb = await p.evaluate(() => {
        const m = document.querySelector('.d-ctx-root')?.getBoundingClientRect()
        const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === 'pay').getBoundingClientRect()
        return { first: document.activeElement?.dataset.cmd, m: m && { x: m.x, y: m.y, b: m.bottom }, n: { l: n.left, r: n.right, t: n.top, b: n.bottom } }
      })
      const under = kb.m && kb.m.y >= kb.n.b - 1 && kb.m.y <= kb.n.b + 40
      const over = kb.m && kb.m.b <= kb.n.t + 1 && kb.m.b >= kb.n.t - 40
      ok(kb.first === 'edit-label' && (under || over) && kb.m.x >= kb.n.l - 1 && kb.m.x <= kb.n.r,
        `Shift+F10 opens the menu by the selected shape (under it, or above it when there is no room), never over it, its first row focused (${JSON.stringify(kb)})`)
      await p.keyboard.press('Escape')
      await frames(p)
      ok(await menuOpen() === 0 && JSON.stringify(await sel()) === '["pay"]' && await p.evaluate(() => document.activeElement === window.bento.canvas.root),
        'Escape closes the menu and only the menu: the selection stays, and the canvas has the focus')

      // lock: by the menu, a badge on the overlay, and it holds still
      await p.keyboard.press('1')
      await frames(p)
      check = await midOf(p, 'check')
      await p.mouse.click(check.x, check.y, { button: 'right' })
      await frames(p)
      await clickRow('lock')
      const locked = await item(p, 'check')
      const badge = await p.evaluate(() => { const b = document.querySelector('.d-overlay .d-lock'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width } })
      const box = await rectOf(p, 'check')
      ok(locked.locked === true && !!badge && near(badge.x, box.x + box.w, 2) && near(badge.y, box.y, 2) && badge.w >= 14,
        `Lock sets locked, and a lock badge sits on the shape's top right corner (${JSON.stringify([badge, box])})`)
      const handles = await p.evaluate(() => document.querySelectorAll('.d-overlay .d-h').length)
      ok(handles === 0, `a locked shape offers no handle to size, turn or connect it (${handles})`)
      await drag(p, check, { x: check.x + 120, y: check.y + 60 })
      const still = await item(p, 'check')
      await p.keyboard.press('Delete')
      await p.keyboard.press('Enter')
      await frames(p)
      ok(still.x === locked.x && still.y === locked.y && !!(await item(p, 'check')) && await p.evaluate(() => !document.querySelector('.d-edit')),
        'it cannot be dragged, deleted or edited, but it stays selected')
      await p.mouse.click(check.x, check.y, { button: 'right' })
      await frames(p)
      const unlockRow = await p.evaluate(() => document.querySelector('.d-ctx [data-cmd="lock"] .d-ctx-text')?.textContent)
      const offRows = await p.evaluate(() => [...document.querySelectorAll('.d-ctx [data-cmd]:disabled')].map((b) => b.dataset.cmd))
      ok(unlockRow === 'Unlock' && JSON.stringify(offRows) === JSON.stringify(['edit-label', 'cut', 'copy', 'duplicate', 'delete']),
        `its menu offers Unlock, and dims what a locked shape refuses (${unlockRow}; ${JSON.stringify(offRows)})`)
      await p.keyboard.press('Escape')
      await p.keyboard.press('Control+Shift+L')
      await frames(p)
      ok(!('locked' in (await item(p, 'check'))) && await p.evaluate(() => !document.querySelector('.d-overlay .d-lock')), '⇧⌘L unlocks it, and the badge goes')
      const ldepth = await p.evaluate(() => window.bento.store.undoDepth)
      await p.keyboard.press('Control+z')
      ok((await item(p, 'check')).locked === true && await p.evaluate(() => window.bento.store.undoDepth) === ldepth - 1, 'undo locks it again, in one step')
      await p.keyboard.press('Control+z')

      // the palette
      await p.evaluate(() => window.bento.select(['check']))
      await p.evaluate(() => window.bento.canvas.root.focus())
      const order0 = (await items(p)).map((x) => x.id)
      await p.keyboard.press('Control+k')
      await frames(p)
      const pal = await p.evaluate(() => ({ open: !!document.querySelector('.d-cmdk'), focus: document.activeElement?.className, n: document.querySelectorAll('.d-cmdk-row').length }))
      ok(pal.open && pal.focus === 'd-cmdk-input' && pal.n > 20, `⌘K opens the palette with its field focused (${JSON.stringify(pal)})`)
      await p.keyboard.type('bring front')
      const top = await p.evaluate(() => document.querySelector('.d-cmdk-row[aria-selected="true"]')?.dataset.cmd)
      await p.keyboard.press('Enter')
      await frames(p)
      const order1 = (await items(p)).map((x) => x.id)
      ok(top === 'front' && order1.at(-1) === 'check' && order0.at(-1) !== 'check' && await p.evaluate(() => !document.querySelector('.d-cmdk') && document.activeElement === window.bento.canvas.root),
        `"bring front" and Enter bring the shape to the front, close the palette and give the focus back (${top})`)
      await p.keyboard.press('/')
      await frames(p)
      await p.keyboard.type('zzzq')
      const none = await p.evaluate(() => document.querySelector('.d-cmdk-empty')?.textContent)
      await p.keyboard.press('Escape')
      ok(none === 'No command matches.' && await p.evaluate(() => !document.querySelector('.d-cmdk')), `/ opens it too; nothing found says so; Escape closes it (${none})`)
      await p.click('.d-title')
      await p.keyboard.press('End')
      await p.keyboard.type('/?')
      ok(await p.evaluate(() => !document.querySelector('.d-cmdk, .bkd-overlay') && document.querySelector('.d-title').value.endsWith('/?')), '/ and ? typed in the title are characters')
      await p.keyboard.press('Escape')
      await p.evaluate(() => { const t = document.querySelector('.d-title'); t.value = t.value.replace(/\/\?$/, ''); window.bento.canvas.root.focus() })

      // the sheet: every key the commands print, and the canvas's own
      await p.keyboard.press('?')
      await frames(p)
      const sheet = await p.evaluate(() => ({
        title: document.querySelector('[role="dialog"] h2')?.textContent, rows: document.querySelectorAll('.d-keysheet-row').length,
        keyed: window.bento.commands.list().filter((c) => c.keys.length).length,
        dup: [...document.querySelectorAll('.d-keysheet-row')].find((r) => r.querySelector('.d-keysheet-name').textContent === 'Duplicate')?.querySelector('.d-keys').textContent,
        groups: [...document.querySelectorAll('.d-keysheet-group h3')].map((h) => h.textContent),
      }))
      ok(sheet.title === 'Keyboard shortcuts' && sheet.rows === sheet.keyed + 14 && sheet.dup === 'CtrlD' && sheet.groups.join() === 'Tools,Edit,Connectors,Arrange,View,File,Help',
        `? opens the sheet: every command with keys and fourteen gestures (integration: quick-connect's two and the mind map's), by group (${JSON.stringify(sheet)})`)
      await p.keyboard.type('ctrl shift l')
      const found = await p.evaluate(() => [...document.querySelectorAll('.d-keysheet-row .d-keysheet-name')].map((n) => n.textContent))
      ok(JSON.stringify(found) === '["Lock or unlock"]', `its field finds a row by its keys (${JSON.stringify(found)})`)
      await p.keyboard.press('Escape')
      ok(await p.evaluate(() => !!document.querySelector('.bkd-overlay') && document.querySelector('.d-keysheet-search')?.value === ''), 'Escape empties the field first')
      await p.keyboard.press('Escape')
      ok(await p.evaluate(() => !document.querySelector('.bkd-overlay') && document.activeElement === window.bento.canvas.root), 'and then closes the sheet, the focus back on the canvas')

      // the tool letters
      await p.keyboard.press('Escape')
      await p.keyboard.press('r')
      const at = await paperAt({ x: 1150, y: 780 })
      const where = await p.evaluate((s) => window.bento.canvas.toPage(s.x, s.y), at)
      await p.mouse.click(at.x, at.y)
      await frames(p)
      const r = (await items(p)).find((x) => x.kind === 'rect' && Math.abs(x.x + x.w / 2 - where.x) < 16 && Math.abs(x.y + x.h / 2 - where.y) < 16)
      await p.keyboard.press('a')
      const tool = await p.evaluate(() => window.bento.canvas.tool.t)
      ok(!!r && tool === 'edge', `R then a click places a rectangle; A takes the connector (${JSON.stringify(r && [r.x, r.y])}, ${tool})`)
      await p.keyboard.press('Escape')

      // a long press with a finger opens the menu, and moves nothing
      const sorry = await midOf(p, 'sorry')
      const s0 = await item(p, 'sorry')
      await p.evaluate((q) => window.bento.canvas.root.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: q.x, clientY: q.y, button: 0, buttons: 1, bubbles: true, cancelable: true })), sorry)
      await p.evaluate((q) => window.bento.canvas.root.dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: q.x + 3, clientY: q.y + 2, button: -1, buttons: 1, bubbles: true, cancelable: true })), sorry)
      await p.waitForTimeout(700)
      const lp = await menuRows()
      await p.evaluate((q) => window.bento.canvas.root.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: q.x + 3, clientY: q.y + 2, button: 0, buttons: 0, bubbles: true, cancelable: true })), sorry)
      await frames(p)
      const s1 = await item(p, 'sorry')
      ok(lp[0] === 'edit-label' && JSON.stringify(await sel()) === '["sorry"]' && s1.x === s0.x && s1.y === s0.y && await menuOpen() === 1,
        `a finger held still opens the shape's menu, moves nothing, and the menu stays when it lifts (${JSON.stringify(lp.slice(0, 2))})`)
      await p.keyboard.press('Escape')

      // a French keyboard types 1 with Shift: it still fits the page
      const camKept = await cam()
      await p.evaluate(() => window.bento.canvas.setCamera({ x: 9000, y: 9000, z: 0.5 }))
      await p.evaluate(() => { const r = window.bento.canvas.root; r.focus(); r.dispatchEvent(new KeyboardEvent('keydown', { key: '1', code: 'Digit1', shiftKey: true, bubbles: true, cancelable: true })) })
      await frames(p)
      const fitCam = await cam()
      ok(fitCam.x < 5000 && fitCam.z !== 0.5, `Shift+1, the 1 of a French keyboard, fits the page (${JSON.stringify(fitCam)})`)
      await p.evaluate((c) => window.bento.canvas.setCamera(c), camKept)
      await frames(p)
      check = await midOf(p, 'check')

      // a menu is for one page: when the page changes under it, it closes
      await p.mouse.click(check.x, check.y, { button: 'right' })
      await frames(p)
      const openBefore = await menuOpen()
      const page0 = await p.evaluate(() => window.bento.store.pageId)
      await p.evaluate(() => window.bento.commands.run('add-page'))
      await frames(p)
      const page1 = await p.evaluate(() => window.bento.store.pageId)
      ok(openBefore === 1 && page1 !== page0 && await menuOpen() === 0, `another page closes the menu opened on this one (${openBefore} open, then ${await menuOpen()})`)
      await p.evaluate(() => window.bento.store.undo())
      await frames(p)
      if (await p.evaluate(() => window.bento.store.pageId) !== page0) await p.evaluate((id) => window.bento.store.openPage(id), page0)
      await frames(p)

      // in the audit language every word of the menu, the palette and the sheet is wrapped
      await p.evaluate(() => window.bento.i18n.setLocale('x-pseudo'))
      const loose = []
      await p.mouse.click(check.x, check.y, { button: 'right' })
      await frames(p)
      const words = () => p.evaluate(() => {
        const out = []
        for (const n of document.querySelectorAll('.d-ctx *, .d-cmdk *, .bkd-overlay *')) {
          if (n.tagName === 'KBD') continue
          for (const a of ['aria-label', 'placeholder', 'title']) if (n.getAttribute(a)) out.push(n.getAttribute(a))
          for (const c of n.childNodes) if (c.nodeType === 3 && c.data.trim()) out.push(c.data.trim())
        }
        return out
      })
      const plain = (x) => !x.includes('⟦') && !/^(✓|›|or)$/.test(x)
      for (const w of await words()) if (plain(w)) loose.push(w)
      await p.keyboard.press('Escape')
      await p.keyboard.press('Control+k')
      for (const w of await words()) if (plain(w)) loose.push(w)
      await p.keyboard.press('Escape')
      await p.keyboard.press('?')
      const sheetWords = await words()
      for (const w of sheetWords) if (plain(w) && !/^[A-Za-z]$/.test(w)) loose.push(w)
      await p.keyboard.press('Escape')
      ok(sheetWords.length > 50 && loose.length === 0, `in the audit language every word of the menu, the palette and the sheet goes through t() (not: ${JSON.stringify(loose)})`)
      ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    } catch (e) { ok(false, `section T stopped: ${e.message.split('\n')[0]}`) }
    await ctx.close()
  }

  // ──────────────────────────────────────────── U. arrange and groups
  if (section('U. arrange and groups')) {
    const { ctx, p, requests, errors } = await fresh()
    // a build without the feature fails a row here rather than stopping the rig
    try {
      const R = (id, x, y, w, h, over = {}) => ({ id, kind: 'rect', x, y, w, h, text: id.toUpperCase(), ...over })
      await p.evaluate((shapes) => window.bento.loadDoc(JSON.stringify({ format: 'bento/draw', version: 1, docId: 'arr', title: 'Arrange', router: 2, pages: [{ id: 'p-1', name: 'P', shapes }] })), [
        R('a', 0, 0, 100, 60), R('b', 200, 40, 60, 100), R('c', 400, 10, 80, 40),
        { id: 'ab', kind: 'edge', from: { el: 'a', x: 100, y: 30 }, to: { el: 'b', x: 200, y: 90 } },
        R('z', 0, 400, 80, 80), { id: 'F', kind: 'frame', x: 600, y: 300, w: 300, h: 200, text: 'Frame' }, R('s', 650, 350, 40, 40),
      ])
      await p.waitForTimeout(100)
      await frames(p)
      const sel = () => p.evaluate(() => [...window.bento.store.selection].sort())
      const xs = async (...ids) => { const all = await items(p); return ids.map((id) => { const s = all.find((x) => x.id === id); return [s.x, s.y] }) }
      const openSub = async (name) => {
        const r = await p.evaluate((name) => { const b = [...document.querySelectorAll('.d-ctx-root .d-ctx-item')].find((x) => x.querySelector('.d-ctx-text').textContent === name); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.x + 30, y: q.y + q.height / 2 } }, name)
        if (r) { await p.mouse.move(r.x, r.y); await frames(p) }
        return !!r
      }
      const clickRow = async (cmd) => {
        const r = await p.evaluate((cmd) => { const b = document.querySelector(`.d-ctx [data-cmd="${cmd}"]`); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 } }, cmd)
        if (r) { await p.mouse.click(r.x, r.y); await frames(p) }
        return !!r
      }

      // a marquee, then Arrange › Align top from the right-click menu
      const m0 = await toClient(p, { x: -30, y: -30 }), m1 = await toClient(p, { x: 520, y: 180 })
      await drag(p, m0, m1)
      ok(JSON.stringify(await sel()) === JSON.stringify(['a', 'ab', 'b', 'c']), `a marquee takes the three shapes and their connector (${JSON.stringify(await sel())})`)
      const depth0 = await p.evaluate(() => window.bento.store.undoDepth)
      const bm = await midOf(p, 'b')
      await p.mouse.click(bm.x, bm.y, { button: 'right' })
      await frames(p)
      ok(await openSub('Arrange') && await clickRow('align-top'), 'a right-click on the selection offers Arrange › Align top')
      const tops = await Promise.all(['a', 'b', 'c'].map((id) => rectOf(p, id)))
      ok(JSON.stringify(await xs('a', 'b', 'c')) === JSON.stringify([[0, 0], [200, 0], [400, 0]]) && tops.every((r) => near(r.y, tops[0].y, 1))
        && await p.evaluate(() => window.bento.store.undoDepth) === depth0 + 1,
        `they line up at the top, in the model and on screen, in one undo step (${JSON.stringify(tops.map((r) => Math.round(r.y)))})`)

      // by keyboard: distribute across, equal gaps on screen
      await p.keyboard.press('Alt+Shift+X')
      await frames(p)
      const rs = await Promise.all(['a', 'b', 'c'].map((id) => rectOf(p, id)))
      const g1 = rs[1].x - (rs[0].x + rs[0].w), g2 = rs[2].x - (rs[1].x + rs[1].w)
      ok(JSON.stringify(await xs('a', 'b', 'c')) === JSON.stringify([[0, 0], [220, 0], [400, 0]]) && near(g1, g2, 1) && g1 > 10,
        `Alt+Shift+X spaces them with equal gaps (${Math.round(g1)} and ${Math.round(g2)} px on screen)`)

      // group, and what a click, a drag, a double-click and Ctrl-click do to it
      await p.keyboard.press('Control+g')
      await frames(p)
      const grp = await p.evaluate(() => { const ids = ['a', 'b', 'c', 'ab']; const g = window.bento.store.page.shapes.find((s) => s.id === 'a').group; return { g, all: ids.every((id) => window.bento.store.page.shapes.find((s) => s.id === id).group === g), z: window.bento.store.page.shapes.find((s) => s.id === 'z').group } })
      const gb = await p.evaluate(() => { const r = document.querySelector('.d-overlay .d-group-box')?.getBoundingClientRect(); return r && { x: r.x, y: r.y, r: r.right, b: r.bottom } })
      const ra = await rectOf(p, 'a'), rc = await rectOf(p, 'c'), rb = await rectOf(p, 'b')
      ok(typeof grp.g === 'string' && grp.all && grp.z === undefined, `⌘G gives the four one group (${JSON.stringify(grp)})`)
      ok(!!gb && gb.x < ra.x && gb.r > rc.x + rc.w && gb.y < ra.y && gb.b > rb.y + rb.h, 'and one dashed box is drawn around all of it')
      await p.keyboard.press('Escape')
      const am = await midOf(p, 'a')
      await p.mouse.click(am.x, am.y)
      await frames(p)
      ok(JSON.stringify(await sel()) === JSON.stringify(['a', 'ab', 'b', 'c']), 'a click on one member selects the whole group')
      const before = await xs('a', 'b', 'c')
      await drag(p, am, { x: am.x + 60, y: am.y + 40 })
      const after = await xs('a', 'b', 'c')
      const dx = after[0][0] - before[0][0], dy = after[0][1] - before[0][1]
      ok(dx > 0 && dy > 0 && after.every((q, i) => q[0] - before[i][0] === dx && q[1] - before[i][1] === dy), `a drag moves the group as one (${dx}, ${dy})`)
      const bm2 = await midOf(p, 'b')
      await p.mouse.dblclick(bm2.x, bm2.y)
      await frames(p)
      const one = await sel()
      const noEdit = await p.evaluate(() => !document.querySelector('.d-edit'))
      await p.mouse.dblclick(bm2.x, bm2.y)
      await frames(p)
      const editing = await p.evaluate(() => !!document.querySelector('.d-edit'))
      ok(JSON.stringify(one) === '["b"]' && noEdit && editing, `a double-click picks the member; the next one edits its text (${JSON.stringify(one)}, ${noEdit}, ${editing})`)
      await p.keyboard.press('Escape')
      await p.keyboard.press('Escape')
      const cm = await midOf(p, 'c')
      await p.keyboard.down('Control')
      await p.mouse.click(cm.x, cm.y)
      await p.keyboard.up('Control')
      await frames(p)
      ok(JSON.stringify(await sel()) === '["c"]', `Ctrl-click picks one member (${JSON.stringify(await sel())})`)
      // and with the whole group already selected, Ctrl-click still picks the one
      await p.keyboard.press('Escape')
      await p.mouse.click(cm.x, cm.y)
      await frames(p)
      const whole = await sel()
      const am2 = await midOf(p, 'a')
      await p.keyboard.down('Control')
      await p.mouse.click(am2.x, am2.y)
      await p.keyboard.up('Control')
      await frames(p)
      ok(JSON.stringify(whole) === JSON.stringify(['a', 'ab', 'b', 'c']) && JSON.stringify(await sel()) === '["a"]',
        `Ctrl-click inside the selected group picks that member out of it (${JSON.stringify(whole)} → ${JSON.stringify(await sel())})`)
      await p.keyboard.press('Escape')

      // a copy of a group is a group of its own
      await p.mouse.click(am.x + 60, am.y + 40)
      await p.keyboard.press('Control+d')
      await frames(p)
      const copies = await p.evaluate(() => { const s = window.bento.store; return [...s.selection].map((id) => s.page.shapes.find((x) => x.id === id).group) })
      ok(copies.length === 4 && new Set(copies).size === 1 && copies[0] !== grp.g, `⌘D on a group makes a new group of copies (${JSON.stringify([...new Set(copies)])})`)
      await p.keyboard.press('Control+z')
      await frames(p)

      // ungroup, and undo
      await p.mouse.click(am.x + 60, am.y + 40)
      await p.keyboard.press('Control+Shift+G')
      await frames(p)
      await p.keyboard.press('Escape')
      await p.mouse.click(am.x + 60, am.y + 40)
      await frames(p)
      const lone = await sel()
      await p.keyboard.press('Control+z')
      await frames(p)
      ok(JSON.stringify(lone) === '["a"]' && await p.evaluate((g) => ['a', 'b', 'c', 'ab'].every((id) => window.bento.store.page.shapes.find((s) => s.id === id).group === g), grp.g),
        `⇧⌘G ungroups (a click then takes one shape), and undo groups them again (${JSON.stringify(lone)})`)

      // one shape lines up in its frame; outside one, Arrange is not offered
      const sm = await midOf(p, 's')
      await p.mouse.click(sm.x, sm.y, { button: 'right' })
      await frames(p)
      ok(await openSub('Arrange') && await clickRow('align-right'), 'a shape in a frame offers Arrange › Align right')
      ok(JSON.stringify(await xs('s')) === JSON.stringify([[860, 350]]), `it lines up with the frame's right side (${JSON.stringify(await xs('s'))})`)
      const zm = await midOf(p, 'z')
      await p.mouse.click(zm.x, zm.y, { button: 'right' })
      await frames(p)
      const zrows = await p.evaluate(() => [...document.querySelectorAll('.d-ctx-root .d-ctx-text')].map((n) => n.textContent))
      ok(!zrows.includes('Arrange') && zrows.includes('Duplicate'), `a shape on its own has no Arrange submenu: nothing in it would apply (${JSON.stringify(zrows)})`)
      await p.keyboard.press('Escape')

      // the palette reaches them too, and the saved file keeps the groups
      await p.evaluate(() => window.bento.select(['a', 'z', 's']))
      await p.evaluate(() => window.bento.canvas.root.focus())
      await p.keyboard.press('Control+k')
      await p.keyboard.type('arrange in a grid')
      await p.keyboard.press('Enter')
      await frames(p)
      const tidied = await xs('z', 's')
      ok(tidied[0][0] !== 0 || tidied[0][1] !== 400, `the palette finds and runs Arrange in a grid (${JSON.stringify(tidied)})`)
      const saved = await p.evaluate(() => window.bento.file())
      const block = JSON.parse(blockOf(saved).replace(/\\u003c/g, '<'))
      const kept = block.pages[0].shapes.filter((s) => s.group === grp.g).map((s) => s.id).sort()
      ok(JSON.stringify(kept) === JSON.stringify(['a', 'ab', 'b', 'c']), `the saved file keeps the group on each member (${JSON.stringify(kept)})`)
      ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    } catch (e) { ok(false, `section U stopped: ${e.message.split('\n')[0]}`) }
    await ctx.close()
  }

  // ──────────────────────────── Ub. the arrange keys, clear of the browser's
  if (section('Ub. the arrange keys, clear of the browser\'s')) {
    const { ctx, p, requests, errors } = await fresh()
    try {
      const R = (id, x, y, w, h) => ({ id, kind: 'rect', x, y, w, h, text: id.toUpperCase() })
      await p.evaluate((shapes) => window.bento.loadDoc(JSON.stringify({ format: 'bento/draw', version: 1, docId: 'arr2', title: 'Arrange', router: 2, pages: [{ id: 'p-1', name: 'P', shapes }] })), [
        R('a', 0, 0, 100, 60), R('b', 200, 40, 60, 100), R('c', 400, 10, 80, 40),
      ])
      await p.waitForTimeout(100)
      await frames(p)
      // what the app did with a press: a listener after the app's, on the window
      await p.evaluate(() => { window.__held = []; addEventListener('keydown', (e) => { if (e.altKey && e.key !== 'Alt' && e.key !== 'Shift') window.__held.push(e.defaultPrevented) }) })
      const rights = async () => Promise.all(['a', 'b', 'c'].map(async (id) => { const r = await rectOf(p, id); return Math.round(r.x + r.w) }))
      await p.evaluate(() => { window.bento.select(['a', 'b', 'c']); window.bento.canvas.root.focus() })
      await frames(p)
      const before = await rights()
      const depth = await p.evaluate(() => window.bento.store.undoDepth)
      for (const k of ['Alt+D', 'Alt+H', 'Alt+V', 'Alt+S']) await p.keyboard.press(k)
      await frames(p)
      const held = await p.evaluate(() => window.__held.splice(0))
      ok(JSON.stringify(await rights()) === JSON.stringify(before) && await p.evaluate(() => window.bento.store.undoDepth) === depth && held.length === 4 && held.every((x) => !x),
        `Alt+D, H, V and S are left to the browser: nothing moves and no press is held back (${JSON.stringify(held)})`)
      await p.evaluate(() => window.bento.canvas.root.focus())
      await p.keyboard.press('Alt+Shift+D')
      await frames(p)
      const after = await rights()
      ok(after.every((x) => near(x, after[0], 1)) && after[0] !== before[0],
        `Alt+Shift+D lines their right sides up on screen (${JSON.stringify(before)} → ${JSON.stringify(after)})`)
      // the sheet says what the keys are, and the grid is not a "Tidy"
      await p.keyboard.press('?')
      await frames(p)
      const sheet = await p.evaluate(() => [...document.querySelectorAll('.bkd-overlay [aria-label]')].map((n) => n.getAttribute('aria-label')))
      const line = (w) => sheet.find((x) => x.startsWith(`${w}:`)) ?? ''
      ok(/Shift Alt T$/.test(line('Arrange in a grid')) && /Shift Alt D$/.test(line('Align right')) && /Shift Alt X$/.test(line('Distribute horizontally')) && !sheet.some((x) => /^Tidy/.test(x)),
        `the sheet lists Arrange in a grid, Align right and Distribute with Shift+Alt (${JSON.stringify([line('Arrange in a grid'), line('Align right'), line('Distribute horizontally')])})`)
      await p.keyboard.press('Escape')
      ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    } catch (e) { ok(false, `section Ub stopped: ${e.message.split('\n')[0]}`) }
    await ctx.close()
  }

  // ───────────────────────────────────────────────────────────── R. smart guides
  if (section('R. smart guides')) {
    const { ctx, p, errors, requests } = await fresh()
    const rect = (id, x, y) => ({ id, kind: 'rect', x, y, w: 120, h: 80, text: id })
    const put = async (shapes) => {
      await p.evaluate((shapes) => {
        const d = JSON.parse(window.bento.serialize())
        d.pages = [{ id: 'p-1', name: 'R', shapes }]
        window.bento.loadDoc(JSON.stringify(d))
      }, shapes)
      await frames(p); await frames(p)
      await p.evaluate(() => window.bento.canvas.setCamera({ x: -100, y: -100, z: 1 }))
      await frames(p)
    }
    /** Press on `id`, move it by (dx, dy) page units at zoom 1, look, then let go. */
    const hold = async (id, dx, dy, alt = false) => {
      const m = await midOf(p, id)
      await p.mouse.move(m.x, m.y)
      await p.mouse.down()
      if (alt) await p.keyboard.down('Alt')
      for (let i = 1; i <= 6; i++) await p.mouse.move(m.x + (dx * i) / 6, m.y + (dy * i) / 6)
      await frames(p)
      const seen = await p.evaluate(() => {
        const c = window.bento.canvas
        const r = c.root.getBoundingClientRect()
        return {
          lines: [...document.querySelectorAll('.d-overlay .d-guide')].map((n) => { const b = n.getBoundingClientRect(); return { x: b.x - r.left, y: b.y - r.top, w: b.width, h: b.height } }),
          gaps: [...document.querySelectorAll('.d-overlay .d-gap')].map((n) => { const b = n.getBoundingClientRect(); return { x: b.x - r.left, w: b.width } }),
        }
      })
      const screenX = (x) => p.evaluate((x) => window.bento.canvas.toScreen({ x, y: 0 }).x, x)
      await p.mouse.up()
      if (alt) await p.keyboard.up('Alt')
      await frames(p)
      return { ...seen, screenX }
    }
    const depthR = () => p.evaluate(() => window.bento.store.undoDepth)

    // a left edge dragged to within a few units of another's lines up with it,
    // off the grid; the other has a heavy line, so padded boxes would miss
    await put([{ ...rect('a', 5, 7), sw: 8 }, rect('b', 300, 300)])
    const d0 = await depthR()
    const h1 = await hold('b', -293, 0)
    const b1 = await item(p, 'b')
    const x5 = await h1.screenX(5)
    ok(b1.x === 5 && h1.lines.some((l) => near(l.x, x5, 1) && l.w <= 1.5 && l.h > 80) && await depthR() === d0 + 1,
      `dragged to x 7, the shape lands on the other's left edge at 5 (not the grid's 0), a guide is drawn there while it holds, and the drag is one step (${JSON.stringify([b1.x, b1.y, h1.lines, x5])})`)
    const r1 = await rectOf(p, 'b'), ra = await rectOf(p, 'a')
    ok(near(r1.x, ra.x, 0.5), `the drawn shapes' left edges meet on screen (${r1.x} and ${ra.x})`)
    await p.keyboard.press('ControlOrMeta+z')
    await frames(p)
    ok((await item(p, 'b')).x === 300 && (await p.evaluate(() => document.querySelectorAll('.d-overlay .d-guide').length)) === 0, 'one undo puts it back, and no guide is left on screen')

    // Alt suspends the guides as it does the grid
    const h2 = await hold('b', -293, 0, true)
    const b2 = await item(p, 'b')
    ok(b2.x === 7 && h2.lines.length === 0, `with Alt held it lands where it was dropped, with no guide (${JSON.stringify([b2.x, h2.lines.length])})`)
    await p.keyboard.press('ControlOrMeta+z')
    await frames(p)

    // in a row of two, near the middle: equal gaps, both marked, and the tops meet
    await put([rect('a', 5, 7), rect('c', 405, 7), rect('b', 300, 300)])
    const h3 = await hold('b', -93, -291)
    const b3 = await item(p, 'b')
    ok(b3.x === 205 && b3.y === 7 && h3.gaps.length === 2 && h3.gaps.every((g) => near(g.w, 80, 1)),
      `between two in a row it lands with 80 on each side and its top on theirs, the two gaps marked (${JSON.stringify([b3.x, b3.y, h3.gaps])})`)
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ───────────────────── Tb. keys from anywhere, the More menu, key hints
  if (section('Tb. keys from anywhere, the More menu in sections, key hints')) {
    const { ctx, p, requests, errors } = await fresh()
    const active = () => p.evaluate(() => { const a = document.activeElement; return a === document.body ? 'body' : a.classList.contains('d-canvas') ? 'canvas' : `${a.tagName}.${a.className}` })
    const tool = () => p.evaluate(() => JSON.stringify(window.bento.canvas.tool))
    const toSelect = async () => { await p.evaluate(() => window.bento.canvas.setTool({ t: 'select' })); await frames(p) }

    // the file has just opened: no click yet, and the keys already work
    ok(await active() === 'canvas', `the canvas has the focus once the drawing is open (${await active()})`)
    const ring = () => p.evaluate(() => getComputedStyle(document.querySelector('.d-canvas')).boxShadow)
    const quiet = await ring()
    await p.keyboard.press('r')
    ok(await tool() === JSON.stringify({ t: 'place', kind: 'rect' }), `R, before any click, picks the rectangle (${await tool()})`)
    const loud = await ring()
    ok(quiet === 'none' && loud !== 'none', `the canvas shows no focus ring as the file opens, and shows it from the first key (${JSON.stringify([quiet, loud])})`)
    await toSelect()

    // the focus on <body>: a tool letter, Enter and a ⌘ chord are the canvas's
    await p.evaluate(() => document.activeElement.blur())
    await p.keyboard.press('o')
    ok(await tool() === JSON.stringify({ t: 'place', kind: 'ellipse' }) && await active() === 'canvas', `with the focus on <body>, O picks the ellipse and the canvas takes the focus (${await tool()}, ${await active()})`)
    await toSelect()
    await p.evaluate(() => { window.bento.select(['check']); document.activeElement.blur() })
    await frames(p)
    const n0 = (await items(p)).length
    await p.keyboard.press('Control+d')
    await frames(p)
    ok((await items(p)).length === n0 + 1, `with the focus on <body>, Ctrl+D duplicates the selection (${(await items(p)).length - n0} new)`)
    await p.keyboard.press('Control+z')
    await p.evaluate(() => { window.bento.select(['check']); document.activeElement.blur() })
    await frames(p)
    await p.keyboard.press('Enter')
    await frames(p)
    ok(await p.evaluate(() => !!document.querySelector('.d-canvas textarea')), 'with the focus on <body>, Enter edits the selected shape\'s text')
    await p.keyboard.press('Escape')
    await frames(p)
    // Tab on <body> stays the browser's: it selects no shape
    await p.evaluate(() => { window.bento.select([]); document.activeElement.blur() })
    await p.keyboard.press('Tab')
    await frames(p)
    ok((await p.evaluate(() => window.bento.store.selection.size)) === 0, 'Tab on <body> is left to the browser (no shape is selected)')

    // after a click on a button of the chrome: a letter is the canvas's, Enter the button's
    const zoomIn = await p.evaluate(() => { const b = [...document.querySelectorAll('.d-zoom .d-btn')].find((x) => x.getAttribute('aria-label') === 'Zoom in'); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
    await p.mouse.click(zoomIn.x, zoomIn.y)
    await frames(p)
    const z1 = await p.evaluate(() => window.bento.canvas.cam.z)
    const onButton = await active()
    await p.keyboard.press('Enter')
    await frames(p)
    const z2 = await p.evaluate(() => window.bento.canvas.cam.z)
    ok(onButton.startsWith('BUTTON') && z2 > z1 * 1.1, `Enter on a chrome button is still the button's (zoom ${z1.toFixed(2)} → ${z2.toFixed(2)}, focus ${onButton})`)
    await p.keyboard.press('t')
    ok(await tool() === JSON.stringify({ t: 'place', kind: 'text' }) && await active() === 'canvas', `after a click on a button, T picks the text tool and the canvas has the focus (${await tool()}, ${await active()})`)
    await toSelect()
    await p.keyboard.press('1')

    // a page added from the palette, or chosen from the pages menu, has the focus
    await p.evaluate(() => document.activeElement.blur())
    await p.keyboard.press('Control+k')
    await p.keyboard.type('add a page')
    await p.keyboard.press('Enter')
    await frames(p)
    const pages = await p.evaluate(() => window.bento.doc.pages.length)
    ok(pages === 2 && await active() === 'canvas', `a page added from the palette (opened from <body>) leaves the focus on the canvas (${pages} pages, ${await active()})`)
    await p.keyboard.press('n')
    ok(await tool() === JSON.stringify({ t: 'place', kind: 'sticky' }), `and N picks the sticky note at once (${await tool()})`)
    await toSelect()
    await p.setViewportSize({ width: 390, height: 800 })
    await frames(p)
    await p.click('.d-pagesel .bkm-trigger')
    const first = await p.evaluate(() => { const b = document.querySelector('.d-pagesel .bkm-menu .bkm-item'); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
    await p.mouse.click(first.x, first.y)
    await frames(p)
    ok(await p.evaluate(() => window.bento.store.pageId === window.bento.doc.pages[0].id) && await active() === 'canvas', `a page chosen from the pages menu leaves the focus on the canvas (${await active()})`)

    // the More menu: in sections, and every row within the window
    await p.setViewportSize({ width: 1440, height: 500 })
    await frames(p)
    await p.click('.d-bar [aria-label="More"]')
    await frames(p)
    const more = await p.evaluate(() => {
      const m = document.querySelector('.bkm-open > .bkm-menu')
      const r = m.getBoundingClientRect()
      return {
        bottom: r.bottom, vh: innerHeight, scrolls: m.scrollHeight > m.clientHeight && getComputedStyle(m).overflowY === 'auto',
        sections: [...m.querySelectorAll('.d-more-group')].map((g) => g.dataset.section),
        loose: [...m.querySelectorAll('.bkm-item')].filter((b) => !b.closest('.d-more-group')).length,
        named: [...m.querySelectorAll('.d-more-group')].every((g) => document.getElementById(g.getAttribute('aria-labelledby'))?.textContent),
        text: m.textContent,
      }
    })
    ok(more.bottom <= more.vh && more.scrolls, `the More menu ends inside a 500 px window and scrolls (bottom ${Math.round(more.bottom)} of ${more.vh})`)
    ok(JSON.stringify(more.sections) === JSON.stringify(['file', 'insert', 'import', 'export', 'arrange', 'view', 'help'])  /* integration: every branch's rows */ && more.loose === 0 && more.named,
      `its rows are in named sections, in order (${JSON.stringify(more.sections)}, ${more.loose} outside one)`)
    await p.keyboard.press('ArrowUp') // from no row: the last
    await frames(p)
    const last = await p.evaluate(() => { const a = document.activeElement; const r = a.getBoundingClientRect(); return { text: a.textContent, top: r.top, bottom: r.bottom, vh: innerHeight } })
    ok(last.text === 'About bento/draw' && last.top >= 0 && last.bottom <= last.vh, `its last row, About, is reached by keyboard and is on screen (${JSON.stringify(last)})`)
    await p.keyboard.press('Enter')
    await frames(p)
    ok(await p.evaluate(() => !!document.querySelector('.bkd-overlay')), 'and it opens')
    await p.keyboard.press('Escape')
    await frames(p)
    // an 800 x 600 window wraps the bar onto two rows, so the button (and the
    // popup under it) sits lower: the menu still ends inside the window
    await p.setViewportSize({ width: 800, height: 600 })
    await frames(p)
    await p.click('.d-bar [aria-label="More"]')
    await frames(p)
    const low = await p.evaluate(() => {
      const t = document.querySelector('.d-bar [aria-label="More"]').getBoundingClientRect()
      const m = document.querySelector('.bkm-open > .bkm-menu').getBoundingClientRect()
      return { trigger: Math.round(t.bottom), bottom: Math.round(m.bottom), vh: innerHeight }
    })
    ok(low.bottom <= low.vh, `with the bar on two rows the More menu still ends inside the window (${JSON.stringify(low)})`)
    await p.keyboard.press('Escape')
    await p.setViewportSize({ width: 1440, height: 500 })
    await frames(p)

    // one way of writing a key, and never ⌘ off a Mac
    await p.click('.d-bar [aria-label="More"]')
    const hints = await p.evaluate(() => [...document.querySelectorAll('.bkm-open .d-more-key')].map((k) => k.textContent))
    const labels = await p.evaluate(() => [...document.querySelectorAll('[aria-label], [title]')].flatMap((n) => [n.getAttribute('aria-label'), n.getAttribute('title')]).filter(Boolean))
    ok(JSON.stringify(hints) === JSON.stringify(['Ctrl+Shift+S', 'Alt+L', 'Shift+Alt+L', 'Shift+Alt+C', 'Shift+C', 'Shift+L', 'F5', 'Ctrl+F', 'Shift+Alt+M', 'Ctrl+K', '?'])  /* integration: every branch's keyed rows */ && !/[⌘⇧]/.test(more.text) && !/\(⌘/.test(more.text),
      `the More menu shows keys at the end of a row, as the right-click menu does (${JSON.stringify(hints)})`)
    ok(labels.every((l) => !/[⌘⇧]/.test(l)) && labels.includes('Undo (Ctrl+Z)'), `no name or tooltip says ⌘ off a Mac; Undo says Ctrl+Z (${JSON.stringify(labels.filter((l) => /[⌘⇧]|Ctrl/.test(l)))})`)
    await p.keyboard.press('Escape')
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()

    // a touch-only device shows no key hints, a tablet's wide window too
    {
      const tctx = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true })
      const tp = await tctx.newPage()
      await tp.goto(SHELL_URL)
      await tp.waitForFunction(() => window.bento?.doc)
      await frames(tp)
      const coarse = await tp.evaluate(() => matchMedia('(pointer: coarse) and (not (any-pointer: fine))').matches)
      await tp.evaluate(() => { window.bento.select(['check']); window.bento.commands.run('context-menu') })
      await tp.evaluate(() => document.querySelector('.bkm .bkm-trigger[aria-label="More"]').click())
      await frames(tp)
      const shown = await tp.evaluate(() => [...document.querySelectorAll('.d-ctx-item kbd, .bkm-open .d-more-key')].filter((k) => k.getBoundingClientRect().width > 0).length)
      const rows = await tp.evaluate(() => document.querySelectorAll('.d-ctx-item kbd, .bkm-open .d-more-key').length)
      ok(coarse && rows > 3 && shown === 0, `with only a finger to point, no key hint is shown (${shown} shown, coarse ${coarse})`)
      await tctx.close()
    }
  }

  // ─────────────────────────────────────────────── V. pictures of the drawing
  if (section('V. pictures of the drawing')) {
    const { ctx, p, requests, errors } = await fresh()
    const PAPER = [0xf7, 0xf8, 0xfa]
    /** Decode a PNG (bytes as base64) in the page through an <img>: its size,
     *  a corner pixel, and how much of it is not the paper. */
    const look = (b64) => p.evaluate(async ([b64, paper]) => {
      const img = new Image()
      img.src = `data:image/png;base64,${b64}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      const g = c.getContext('2d')
      g.drawImage(img, 0, 0)
      const px = g.getImageData(0, 0, c.width, c.height).data
      let ink = 0
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] > 0 && Math.abs(px[i] - paper[0]) + Math.abs(px[i + 1] - paper[1]) + Math.abs(px[i + 2] - paper[2]) > 24) ink++
      }
      return { w: img.naturalWidth, h: img.naturalHeight, corner: [...px.slice(0, 4)], ink: ink / (px.length / 4) }
    }, [b64, PAPER])
    const asPng = async (opts) => Buffer.from((await p.evaluate(async (o) => (await window.bento.exportPng({ ...o, as: 'dataURL' })), opts)).split(',')[1], 'base64')
    /** The size the SVG export says the page or the selection is, in page px. */
    const svgBox = (only = false) => p.evaluate((only) => {
      const m = /viewBox="[^ ]+ [^ ]+ ([^ ]+) ([^"]+)"/.exec(window.bento.exportSvg(only))
      return { w: Number(m[1]), h: Number(m[2]) }
    }, only)
    const chunkOf = (buf) => {
      // the iTXt chunk named bento/draw, found by walking the chunks
      for (let at = 8; at + 12 <= buf.length;) {
        const size = buf.readUInt32BE(at), type = buf.toString('latin1', at + 4, at + 8)
        if (type === 'iTXt' && buf.toString('latin1', at + 8, at + 8 + 11) === 'bento/draw\0') return { at, size, last: buf.toString('latin1', at + 12 + size + 4, at + 12 + size + 8) }
        at += 12 + size
      }
      return null
    }
    const state = () => p.evaluate(() => ({ shapes: JSON.parse(JSON.stringify(window.bento.store.page.shapes)), dirty: window.bento.store.dirty, rev: window.bento.store.revision }))
    const choose = async (menu, name, mimeType, buffer) => {
      await p.evaluate(() => window.bento.canvas.root.focus())
      await p.getByRole('button', { name: 'More', exact: true }).click()
      const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.locator('.bkm-item', { hasText: menu }).click()])
      await chooser.setFiles({ name, mimeType, buffer })
    }
    const toastSays = (words) => p.waitForFunction((w) => { const n = document.querySelector('.d-toast'); return n && !n.hidden && n.textContent.includes(w) }, words, { timeout: 8000 }).then(() => true, () => false)
    const toastGone = () => p.evaluate(() => { const n = document.querySelector('.d-toast'); if (n) n.hidden = true })

    const TICK = 'Include the editable drawing'
    const openExport = async () => {
      await p.getByRole('button', { name: 'More', exact: true }).click()
      await p.locator('.bkm-item', { hasText: 'Export PNG…' }).click()
    }
    const xp = (sel, words) => p.locator(`.bkd-card ${sel}`, { hasText: words })
    /** The dialog's Copy, on SVG with the drawing included: the text it wrote. */
    const copySvgWithDrawing = async (selection) => {
      const n = await p.evaluate(() => window.__clip.length)
      await openExport()
      await xp('.d-xp-seg button', 'SVG').click()
      if (selection) await xp('.d-xp-radio', 'Selection').click()
      await xp('label', TICK).click()
      await xp('button', /^Copy$/).click()
      await p.waitForFunction((n) => window.__clip.length > n, n, { timeout: 5000 }).catch(() => {})
      return p.evaluate(() => (window.__clip.filter(([ty]) => ty === 'text/plain' || ty === 'text').at(-1) ?? [])[1] ?? '')
    }
    const api = await p.evaluate(() => typeof window.bento.exportPng === 'function' && typeof window.bento.addPicture === 'function')
    ok(api, 'bento.exportPng and bento.addPicture are there for scripts')
    const plainSvg = await p.evaluate(async () => {
      const dt = new DataTransfer()
      dt.setData('text/plain', '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"><rect width="9" height="9"/></svg>')
      const n0 = window.bento.store.page.shapes.length
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
      await new Promise((r) => requestAnimationFrame(r))
      return window.bento.store.page.shapes.length - n0
    })
    ok(plainSvg === 0 && await toastSays('no drawing in it'), `pasted SVG text with no drawing in it is said so, and makes no sticky notes (${plainSvg})`)

    if (api) {
      // the page, at 2x, on its paper
      const s0 = await state()
      const box = await svgBox()
      const png2 = await asPng({ scale: 2, transparent: false, embed: true })
      const v2 = await look(png2.toString('base64'))
      ok(v2.w === Math.round(box.w * 2) && v2.h === Math.round(box.h * 2), `a 2x PNG of the page is its bounds and padding times two (${v2.w} × ${v2.h} for ${box.w} × ${box.h})`)
      ok(v2.ink > 0.04 && v2.corner[3] === 255 && near(v2.corner[0], PAPER[0], 2) && near(v2.corner[2], PAPER[2], 2), `it is drawn, on the page's paper (${(v2.ink * 100).toFixed(1)}% ink, corner ${v2.corner})`)
      const ch = chunkOf(png2)
      ok(!!ch && ch.last === 'IEND', `the drawing is in an iTXt chunk named bento/draw, just before IEND (${JSON.stringify(ch)})`)
      const s1 = await state()
      ok(s1.rev === s0.rev && s1.dirty === s0.dirty, 'exporting is not an edit')

      // transparent and 1x
      const png1 = await asPng({ scale: 1, transparent: true })
      const v1 = await look(png1.toString('base64'))
      ok(v1.w === Math.round(box.w) && v1.corner[3] === 0, `a transparent 1x PNG is the page's size with nothing at its corner (${v1.w} × ${v1.h}, corner alpha ${v1.corner[3]})`)

      // brought back through the menu: one paste, glued among itself, one undo
      const before = s1.shapes
      await choose('Add from a picture…', 'Welcome.png', 'image/png', png2)
      await p.waitForFunction((n) => window.bento.store.page.shapes.length > n, before.length, { timeout: 8000 }).catch(() => {})
      await frames(p)
      const back = (await state()).shapes
      const fresh_ = back.filter((x) => !before.some((b) => b.id === x.id))
      const ids = new Set(fresh_.map((x) => x.id))
      const glued = (list, idset) => list.filter((x) => x.kind === 'edge' && idset.has(x.from.el) && idset.has(x.to.el)).length
      const gluedBefore = glued(before, new Set(before.map((x) => x.id)))
      ok(fresh_.length === before.length && back.length === before.length * 2, `the picture adds back as many items as it shows (${fresh_.length} of ${before.length})`)
      ok(glued(fresh_, ids) === gluedBefore && gluedBefore > 0, `its connectors are glued among the new shapes as they were (${glued(fresh_, ids)} of ${gluedBefore})`)
      const sameText = JSON.stringify(before.map((x) => x.text ?? '').sort()) === JSON.stringify(fresh_.map((x) => x.text ?? '').sort())
      const sel = await p.evaluate(() => [...window.bento.store.selection].sort())
      ok(sameText && JSON.stringify(sel) === JSON.stringify([...ids].sort()), 'with the same labels, and selected')
      ok(await toastSays(`Added ${before.length} items`), 'the toast says how many came')
      await p.evaluate(() => window.bento.canvas.root.focus())
      await p.keyboard.press('ControlOrMeta+z')
      await frames(p)
      ok(JSON.stringify((await state()).shapes) === JSON.stringify(before), 'one undo takes all of it back')

      // the draw.io menu takes a picture of ours too, as items, not pages
      const pages0 = await p.evaluate(() => window.bento.doc.pages.length)
      await toastGone()
      await choose('Import from draw.io…', 'Welcome.png', 'image/png', png2)
      const viaDrawio = await toastSays('Added')
      ok(viaDrawio && (await state()).shapes.length === before.length * 2 && await p.evaluate(() => window.bento.doc.pages.length) === pages0,
        'Import from draw.io… with one of our pictures adds its items to the page')
      await p.evaluate(() => window.bento.store.undo())

      // a PNG with nothing in it: said, nothing changed
      const bare = await asPng({ scale: 1 })
      ok(!chunkOf(bare), 'a picture a script asks for with no `embed` carries no chunk')
      await toastGone()
      await choose('Add from a picture…', 'bare.png', 'image/png', bare)
      ok(await toastSays('no drawing in it') && JSON.stringify((await state()).shapes) === JSON.stringify(before), 'a PNG without a drawing is said to have none, and nothing changes')
      const cut = png2.subarray(0, ch.at + 30)
      await toastGone()
      await choose('Add from a picture…', 'cut.png', 'image/png', cut)
      ok(await toastSays('damaged') && JSON.stringify((await state()).shapes) === JSON.stringify(before), 'a cut-off one is damaged, and nothing changes')

      // the selection only: two shapes and the line between them
      const pair = await p.evaluate(() => {
        const sh = window.bento.store.page.shapes
        const e = sh.find((x) => x.kind === 'edge' && x.from.el && x.to.el)
        window.bento.select([e.from.el, e.to.el, e.id])
        return [e.from.el, e.to.el, e.id]
      })
      await frames(p)
      const sbox = await svgBox(true)
      const ps = await asPng({ scale: 3, transparent: false, selectionOnly: true, embed: true })
      const vs = await look(ps.toString('base64'))
      ok(vs.w === Math.round(sbox.w * 3) && vs.h === Math.round(sbox.h * 3) && vs.w < v2.w * 1.5, `a 3x PNG of the selection is the selection's size times three (${vs.w} × ${vs.h} for ${sbox.w} × ${sbox.h})`)
      // the selection changes while the picture is being drawn: it still
      // carries what it shows, not what is selected when it is done
      const raced = await p.evaluate(async (pair) => {
        const B = window.bento
        B.select(pair)
        const made = B.exportPng({ scale: 1, selectionOnly: true, embed: true })
        B.select([])
        const got = await B.addPicture(await made)
        if (got) B.store.undo()
        B.select(pair)
        return got
      }, pair)
      await frames(p)
      ok(raced?.items === 3 && raced?.glued === 1, `a picture of the selection carries the selection even when it is cleared while the picture is drawn (${JSON.stringify(raced)})`)
      // dropped on the window this time
      const dropped = await p.evaluate(async (b64) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
        const dt = new DataTransfer()
        dt.items.add(new File([bytes], 'sel.png', { type: 'image/png' }))
        const over = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })
        document.querySelector('.d-stage').dispatchEvent(over)
        const n0 = window.bento.store.page.shapes.length
        document.querySelector('.d-stage').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
        for (let i = 0; i < 80 && window.bento.store.page.shapes.length === n0; i++) await new Promise((r) => setTimeout(r, 50))
        const made = window.bento.store.page.shapes.slice(n0)
        const ids = new Set(made.map((x) => x.id))
        return { over: over.defaultPrevented, n: made.length, glued: made.filter((x) => x.kind === 'edge' && ids.has(x.from.el) && ids.has(x.to.el)).length, url: location.href }
      }, ps.toString('base64'))
      ok(dropped.over && dropped.n === 3 && dropped.glued === 1 && dropped.url.endsWith('.html'),
        `dropped on the window, the selection's picture adds its two shapes and the line glued between them, and the page stays (${JSON.stringify(dropped)})`)
      await p.evaluate(() => window.bento.store.undo())

      // pasted: an image file, then the SVG text Copy as SVG writes
      const pasted = await p.evaluate(async (b64) => {
        window.bento.canvas.root.focus()
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
        const dt = new DataTransfer()
        dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }))
        const n0 = window.bento.store.page.shapes.length
        document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
        for (let i = 0; i < 80 && window.bento.store.page.shapes.length === n0; i++) await new Promise((r) => setTimeout(r, 50))
        const n = window.bento.store.page.shapes.length - n0
        window.bento.store.undo()
        return n
      }, ps.toString('base64'))
      ok(pasted === 3, `a pasted PNG file adds its items (${pasted})`)
      const copied = await p.evaluate(async () => {
        // the clipboard, as the page sees it: what was written is kept here
        const got = []
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          write: async (items) => { for (const it of items) for (const ty of it.types) got.push([ty, await (await it.getType(ty)).text().catch(() => '')]) },
          writeText: async (s) => { got.push(['text', s]) },
        } })
        window.__clip = got
        return true
      })
      await p.evaluate((ids) => window.bento.select(ids), pair)
      await frames(p)
      await p.getByRole('button', { name: 'More', exact: true }).click()
      const hint = await p.locator('.bkm-item', { hasText: 'Copy as SVG' }).textContent()
      await p.locator('.bkm-item', { hasText: 'Copy as SVG' }).click()
      await p.waitForFunction(() => window.__clip.length > 0, null, { timeout: 5000 }).catch(() => {})
      const svgText = await p.evaluate(() => (window.__clip.find(([ty]) => ty === 'text/plain' || ty === 'text') ?? [])[1] ?? '')
      ok(copied && hint.includes('The selection') && svgText.startsWith('<svg') && !/metadata|bento:scene/.test(svgText), `Copy as SVG, offered for the selection, writes it as SVG text with no drawing inside (${svgText.length} chars)`)
      const carrying = await copySvgWithDrawing(true)
      ok(carrying.startsWith('<svg') && carrying.includes('<metadata><bento:scene'), `the dialog, on SVG with "Include the editable drawing" ticked, copies it with the drawing inside (${carrying.length} chars)`)
      const reSvg = await p.evaluate(async (svg) => {
        const dt = new DataTransfer()
        dt.setData('text/plain', svg)
        const n0 = window.bento.store.page.shapes.length
        document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
        await new Promise((r) => requestAnimationFrame(r))
        const n = window.bento.store.page.shapes.length - n0
        window.bento.store.undo()
        return n
      }, carrying)
      ok(reSvg === 3, `pasting that SVG text adds the three items back (${reSvg})`)
      await p.getByRole('button', { name: 'More', exact: true }).click()
      await p.locator('.bkm-item', { hasText: 'Copy as PNG' }).click()
      await p.waitForFunction(() => window.__clip.some(([ty]) => ty === 'image/png'), null, { timeout: 8000 }).catch(() => {})
      ok(await p.evaluate(() => window.__clip.some(([ty]) => ty === 'image/png')) && await toastSays('Copied as PNG'), 'Copy as PNG writes an image/png to the clipboard')

      // the dialog: the reader's choices, kept in the browser and not the file
      await p.evaluate(() => window.bento.select([]))
      await toastGone()
      await p.getByRole('button', { name: 'More', exact: true }).click()
      await p.locator('.bkm-item', { hasText: 'Export PNG…' }).click()
      await p.locator('.bkd-card .d-xp-seg button', { hasText: '3×' }).click()
      await p.locator('.bkd-card label', { hasText: 'Transparent background' }).click()
      const said = await p.locator('.bkd-card .d-xp-size').textContent()
      const selRadio = p.locator('.bkd-card .d-xp-radio', { hasText: 'Selection (0 items)' }).locator('input')
      const only = (await selRadio.count()) === 1 && await selRadio.isDisabled()
      const [download] = await Promise.all([p.waitForEvent('download'), p.locator('.bkd-card button', { hasText: /^Export$/ }).click()])
      const file = readFileSync(await download.path())
      const vd = await look(file.toString('base64'))
      ok(download.suggestedFilename().endsWith('.png') && vd.w === Math.round(box.w * 3) && vd.corner[3] === 0 && said === `${vd.w} × ${vd.h} px` && only,
        `Export PNG… with 3× and transparent saves ${download.suggestedFilename()} at ${vd.w} × ${vd.h}, as the dialog said (${said}); "Selection" cannot be picked with nothing selected`)
      const kept = await p.evaluate(() => ({ ls: JSON.parse(localStorage.getItem('bento-draw-export') || 'null'), inDoc: JSON.stringify(window.bento.doc).includes('transparent') }))
      ok(kept.ls?.scale === 3 && kept.ls?.transparent === true && !kept.inDoc, `the choice is kept in this browser, not in the drawing (${JSON.stringify(kept)})`)
      await p.getByRole('button', { name: 'More', exact: true }).click()
      await p.locator('.bkm-item', { hasText: 'Export PNG…' }).click()
      const pressed = await p.locator('.bkd-card .d-xp-seg button[aria-pressed="true"]', { hasText: '×' }).textContent()
      ok(pressed === '3×', `opened again, the dialog is on the last choice (${pressed})`)
      await p.keyboard.press('Escape')

      // what the dialog takes: the whole page unless the reader picks the
      // selection, every time it opens, and named as the save names the file
      const oldTitle = await p.evaluate((ids) => { window.bento.select(ids); const was = window.bento.store.doc.title; window.bento.store.doc.title = 'Q3 plan: draft'; return was }, pair)
      await frames(p)
      const exportDialog = async () => {
        await p.getByRole('button', { name: 'More', exact: true }).click()
        await p.locator('.bkm-item', { hasText: 'Export PNG…' }).click()
        return p.evaluate(() => [...document.querySelectorAll('.bkd-card .d-xp-radio')].map((l) => ({ text: l.textContent, on: l.querySelector('input').checked, off: l.querySelector('input').disabled })))
      }
      const exported = async () => {
        const [d] = await Promise.all([p.waitForEvent('download'), p.locator('.bkd-card button', { hasText: /^Export$/ }).click()])
        return { name: d.suggestedFilename(), ...(await look(readFileSync(await d.path()).toString('base64'))) }
      }
      const nSel = await p.evaluate(() => window.bento.store.selection.size)
      const selBox = await svgBox(true)
      const radios = await exportDialog()
      ok(radios.length === 2 && radios[0].text === 'Whole page' && radios[0].on && radios[1].text === `Selection (${nSel} items)` && !radios[1].on && !radios[1].off,
        `with ${nSel} items selected, the dialog offers "Whole page" (picked) and "Selection (${nSel} items)" (${JSON.stringify(radios)})`)
      const pg = await exported()
      ok(pg.w === Math.round(box.w * 3) && pg.h === Math.round(box.h * 3) && pg.name === 'Q3_plan_draft.png',
        `left as it opens, it exports the whole page, not the selection (${pg.w} × ${pg.h}; page ${Math.round(box.w * 3)}, selection ${Math.round(selBox.w * 3)}), as ${pg.name}, the name a save gives (Q3_plan_draft.bento.html)`)
      await exportDialog()
      // (an older dialog has no radios: then the rows below say so, red)
      if (await p.locator('.bkd-card .d-xp-radio', { hasText: 'Selection' }).count()) await p.locator('.bkd-card .d-xp-radio', { hasText: 'Selection' }).click()
      const sl = await exported()
      ok(sl.w === Math.round(selBox.w * 3) && sl.w < Math.round(box.w * 3), `picking "Selection" exports only the selection (${sl.w} × ${sl.h})`)
      const again = await exportDialog()
      ok(again[0]?.on && !again[1]?.on, `opened again, it is back on the whole page: the pick is not remembered (${JSON.stringify(again.map((r) => r.on))})`)
      await p.keyboard.press('Escape')
      await frames(p)
      const refocused = await p.evaluate(() => document.activeElement === window.bento.canvas.root)
      ok(refocused, `the dialog, dismissed, gives the focus back to the canvas (${await p.evaluate(() => document.activeElement?.tagName)})`)
      await p.getByRole('button', { name: 'More', exact: true }).click()
      const [svgDl] = await Promise.all([p.waitForEvent('download'), p.locator('.bkm-item', { hasText: 'Export page as SVG' }).click()])
      ok(svgDl.suggestedFilename() === 'Q3_plan_draft.svg', `Export page as SVG names the file by the same rule (${svgDl.suggestedFilename()})`)
      await p.evaluate((was) => { window.bento.select([]); window.bento.store.doc.title = was }, oldTitle)

      // A PICTURE IS ONLY A PICTURE until the box is ticked. A word hidden
      // behind a shape, and a key no renderer reads: neither is in the bytes
      // of any PNG, and an SVG holds the word only as a word of the picture.
      // The drawing in a PNG is compressed, so looking for the word alone would
      // pass on a leak: there must be no text chunk of any kind.
      const HID = 'HIDDENWORD7731', KEY = 'UNSEENKEY7731'
      await p.evaluate(([HID, KEY]) => {
        window.bento.loadDoc(JSON.stringify({ format: 'bento/draw', version: 1, router: 2, title: 'Plan', pages: [{ id: 'p', name: 'p', shapes: [
          { id: 'under', kind: 'rect', x: 20, y: 20, w: 160, h: 60, text: HID, note: KEY }, { id: 'over', kind: 'rect', x: 0, y: 0, w: 200, h: 100, fill: '#FFFFFF' },
          { id: 'far', kind: 'rect', x: 300, y: 0, w: 80, h: 60 }, { id: 'e', kind: 'edge', from: { el: 'over' }, to: { el: 'far' } },
        ] }] }))
        // a browser that ticked the box in an earlier build
        localStorage.setItem('bento-draw-export', JSON.stringify({ scale: 1, transparent: false, embed: true }))
        // the clipboard's bytes this time, not their text
        window.__bytes = []
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          write: async (items) => { for (const it of items) for (const ty of it.types) { const b = new Uint8Array(await (await it.getType(ty)).arrayBuffer()); let t = ''; for (const c of b) t += String.fromCharCode(c); window.__bytes.push([ty, btoa(t)]); window.__clip.push([ty, new TextDecoder().decode(b)]) } },
          writeText: async (s) => { window.__clip.push(['text', s]); window.__bytes.push(['text', btoa(unescape(encodeURIComponent(s)))]) },
        } })
      }, [HID, KEY])
      await frames(p)
      const types = (buf) => { const out = []; for (let at = 8; at + 12 <= buf.length; at += 12 + buf.readUInt32BE(at)) out.push(buf.toString('latin1', at + 4, at + 8)); return out }
      const leaks = (buf) => {
        if (buf.subarray(1, 4).toString('latin1') === 'PNG') { const t = types(buf); return t.some((x) => /^(iTXt|tEXt|zTXt|eXIf)$/.test(x)) || !t.includes('IDAT') || buf.includes(HID) || buf.includes(KEY) }
        const text = buf.toString('utf8')
        return !text.startsWith('<svg') || /<metadata|bento:|"shapes"/.test(text) || text.includes(KEY) || text.split(HID).length > 2
      }
      const downloads = async (go) => { const [d] = await Promise.all([p.waitForEvent('download'), go()]); return readFileSync(await d.path()) }
      const copies = async (go) => {
        const n = await p.evaluate(() => window.__bytes.length)
        await go()
        await p.waitForFunction((n) => window.__bytes.length > n, n, { timeout: 8000 }).catch(() => {})
        await frames(p)
        return Buffer.from((await p.evaluate(() => window.__bytes.at(-1)))[1], 'base64')
      }
      const menu = (words) => async () => { await p.getByRole('button', { name: 'More', exact: true }).click(); await p.locator('.bkm-item', { hasText: words }).click() }
      const inDialog = (type, button, tick = false) => async () => {
        await openExport()
        await xp('.d-xp-seg button', type).click()
        if (tick) await xp('label', TICK).click()
        await xp('button', button).click()
      }
      const cmd = (id) => () => p.evaluate((id) => { window.bento.canvas.root.focus(); return window.bento.commands.run(id) }, id)
      const both = async () => { await p.evaluate(() => window.bento.select(['under', 'over'])); await frames(p) }
      const plain = {}
      plain['menu, page as SVG'] = await downloads(menu('Export page as SVG'))
      await both()
      plain['menu, selection as SVG'] = await downloads(menu('Export selection as SVG'))
      plain['menu, copy as PNG'] = await copies(menu('Copy as PNG'))
      plain['menu, copy as SVG'] = await copies(menu('Copy as SVG'))
      plain['palette, page as SVG'] = await downloads(cmd('export-svg'))
      plain['palette, selection as SVG'] = await downloads(cmd('export-selection-svg'))
      plain['dialog, PNG'] = await downloads(inDialog('PNG', /^Export$/))
      plain['dialog, SVG'] = await downloads(inDialog('SVG', /^Export$/))
      plain['dialog, copy PNG'] = await copies(inDialog('PNG', /^Copy$/))
      plain['dialog, copy SVG'] = await copies(inDialog('SVG', /^Copy$/))
      plain['bento.exportPng()'] = await asPng({})
      plain['bento.exportSvg()'] = Buffer.from(await p.evaluate(() => window.bento.exportSvg()))
      const leaking = Object.entries(plain).filter(([, b]) => leaks(b)).map(([k]) => k)
      ok(leaking.length === 0 && Object.keys(plain).length === 12, `no export or copy carries the drawing unless asked, even in a browser that ticked the box in an earlier build (leaking: ${JSON.stringify(leaking)})`)

      // ticked: it is in there, comes back whole, and the tick is not kept
      await p.evaluate(() => window.bento.select([]))
      const asked = { png: await downloads(inDialog('PNG', /^Export$/, true)), svg: await downloads(inDialog('SVG', /^Export$/, true)), copied: await copies(inDialog('PNG', /^Copy$/, true)) }
      const came = {}
      for (const [k, buf] of Object.entries(asked)) {
        came[k] = leaks(buf) && await p.evaluate(async ([b64, svg, HID, KEY]) => {
          const got = await window.bento.addPicture(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: svg ? 'image/svg+xml' : 'image/png' }))
          const back = window.bento.store.page.shapes.slice(4)
          if (got) window.bento.store.undo()
          return got?.items === 4 && got?.glued === 1 && back.some((x) => x.text === HID && x.note === KEY)
        }, [buf.toString('base64'), k === 'svg', HID, KEY])
      }
      ok(came.png && came.svg && came.copied, `with the box ticked, a PNG, an SVG and a copied PNG bring back every shape, the hidden word and the glued line (${JSON.stringify(came)})`)
      await openExport()
      const box0 = xp('label', TICK)
      const reopened = { on: await box0.locator('input').isChecked(), words: await box0.textContent(), kept: await p.evaluate(() => localStorage.getItem('bento-draw-export')) }
      ok(!reopened.on && !reopened.kept.includes('embed') && reopened.words.includes('Anyone who gets the picture can open and edit the drawing, including text hidden behind shapes.'),
        `opened again the box is clear, nothing remembers it, and it says what ticking it means (${JSON.stringify(reopened)})`)
      const note = p.locator('.bkd-card .d-xp-svgnote')
      const n0 = await note.isVisible()
      await xp('.d-xp-seg button', 'SVG').click()
      ok(!n0 && await note.isVisible() && (await note.textContent()).includes('including any behind other shapes') && !(await xp('.d-xp-row', 'Scale').isVisible()),
        'on SVG the dialog says its words stay readable text whatever is ticked, and offers no scale')
      await p.keyboard.press('Escape'); await frames(p)

      // pictures made when the drawing was always included (before 2026-12-22)
      const OLD_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAJAAAABICAYAAAAZK3z6AAAHQUlEQVR4AeydCVCUZRjH/7sLGijikakpAoqCqEWEmphHjeTNoYSUqaNWo+bEJOERIaISDB5IioKKKR6opSYzOjk0kVMGEZCUIhheHHLpeHCjuO274uqOI7Ku337Pt/vuzLv7ne/zf/7Pb3bf3ffbXXldfaOSQsvKyVX2dnZX3q6q0dKz6MtQZUh4tHrbjsRDysl+c9XLFDRzDY1KOYjc6mvroFAoIJfJtRRZWligprpGaxtfoeOAdrVE1GVnZ4Ompiaczy/QUnH2fD4c+tppbeMrdBwgA1DnTh3xvvckRG3cirwLF3H9xk1sjt+F0rIKTPWcQMcxrkTLATIAMVXLAj+Dubk5vPznYYSHD5J+OIb4mEhYd7Biu3kj6ICckqb27SyREBuFn5P34fDeeKSeOITBAx01Emf4eeP7xDjNOl8Q3wFSADE7ZDIZbHr1xCBnR7RRPRuxbbzRdeC5AaKbEldmSAc4QIZ02whjcYCMsKiGTIkDZEi3jTAWB8gIi2rIlCQDUEbmGdy+U2VIb3isVjggGYDmLAxUfUKtPc3Rivz4IQI7YHiABE6Id29YB0gC1NDYiG0792FRYAg2bklAReV1w7rCo7XaAZIAzf98OVJ/T8PE994Bm2RdGhKhmqm/3+qk+IGGc4AcQGkZ2cjK+Rdx0RGYOO5dzPpgGqb7ekKpVBrOFR6p1Q6QA+i/i5dV82BOsLa20iQxfKirZpkv0HKAHEB1dXV4qW1bLZfaWVpCJpNpbeMrNBwgB1CP7t1QWFSC+/cfjXkKLl3hL2E0eHlCBTmA3h4+RPWB4R3s2JWkFsvekW3YtB0KhUK9zu9oOUAOIPauKzx0CeJUb+MdXcdg1Dhf+PtOgaXFS7Sc42rUDggK0Kn0M4jasl/ndiavGL5+/vDy8oGn1zRknrsKP/8ZOJVxXue+mAZ1piLcsdjPk/+LPIdpEDJ1QQH6MzsXhSXlqvEMdG5yuRk6d+kKhZm5zuey4RNrLDbTIKSBLfXNYjMNTIsYjcVmGlrSqO8+QQFi4nr16IaAT/1FaSw20yBmYxqMOX/BARKzeDy28A5wgIT32KgjmAJARl1AsZPjAIldAYnH5wBJvIBiy+cA6VGB9Mxz2L4vGSVlpnu9EgdID4Cu37wF9jlL6NodiNv9o0mCRBKge/easP/QEQQFhyE4NALJx3/So8zCnTrZYwRWBc3Dm687IvOfPDCQtiYexbWySuGCEuuZJECLl63AyZRUjBnpDjc3F3yXmIT1324lZt0DOa9274oFs3w0IGXl5GPF2gQwkBoaGh8cZMT35ADKyPwbWdk52LT+G0wa7wGfKROwLjIM+w8eQVl5hU6luF1VjaKSCp3nzx7ORenyuPdICqqq62Br0wPt21mAgXS1uAylFcY9PiIHUMGly3By7IcOHaw0sPS1t0OXLp2Rm3dBs43ygkwmg0LRbK2RX4rbnCXI3NgVieZmT177w347qLq6Wied1lbtYdPzFSxZ+KHg7aOpHrBqb4GrRaWqZ6JauAzqB9te3dGjW1edNEvtYDk1wXa2vXGh4DIa797VSLt56xaKikvg0Mdes43KAhsws/EOG/ewly02oGYDazYuatu2DRWZgukgB9CoEcPR0doK62O2qMc8VwqLsCYyGm6uLnAe8OjXygRzRIeOj6ecVg+YGThurzkhLOhj9YCaDax16EbSh5IDyNzcTDVoXoXT6X9hvJc/vP1mo7yiEuErl5MzulPHDhjm6qwGZ/5sb/Ts/jI5jUILIgcQS7iPXW8cTdqFA4nbcPTgbuxJiEXnTp3YLlLNfchgfDLD0yTBeVgIkgAxceyZyKm/A+xtbaT3lR6WgIk0sgCZiP+ST5MDJPkSipsAB0hc/yUfnQMk+RKKm4DgABWXliNm2wFRGostrr0A02DM+QsKEPuMpHfPbpCroojRWGymQSyIWGymQYzcWUwWm2kQMn9VaYXrfvRbLoLPQT1rnotpEC7DlntmsZ+lT3v/i5+zYxpaVqnfXkEB0k8aP1sKDpADqKjkGubMD8SlK4UIWLoSC74IVv/tE/szOikYamoayQFUV9eAPzKyEPR1uPrfetqo5sbCIjYiOjbB1GojiXzJAfTQtXkzp2PtmmDERIUhYMFcnE7LAL/Rc4AsQMOGvKFxa+CA/iivvKFZ5wt0HCALkJmZmcYlmUyGx3/yTrODL4juAFmARHdGWgJEU8sBEs164wjMATKOOoqWBTmA+jvYIz/7V1g/9rWeke5Dkf7LMdFM4oGf7gA5gJ4ule+h6AAHiGJVJKSJAyShYlGUygGiWBUDatI3FAdIXwdN/HwOkIkDoG/6HCB9HTTx8zlAJg6AvulzgPR10MTPJwtQSupvWBYaiYCloThwOBn19Q0mXiqa6ZMEaOeegwhZvQ5sWmPs6JE4cTIVi79aTdNBU1XVnDc5gGpqa7E5fjfiYiIwd+Z0TJk4FrEb1iAtIwtnc/ObZfMHKg78DwAA///jFTYIAAAABklEQVQDACR9DZJutCQhAAAAvGlUWHRiZW50by9kcmF3AAEAAAB4nG2OQYrCQBBFrzK8dYFOlFnUJTyAuOhMlxpMukOnnSih7y4Zgs6Am+IXj//4E8eYOpdRags5rnxyI8KPpaGJAf0UUrxmS2gl5Ca3hrJrPULvTjag+4nGo/QIwXW2xOHs+r/YIVyaMMdk3xnhhq6F++8d0U0lnNFqK2S7zZNi6z9iMIosjvqd42v7TvLs2Ktj/jR/xxQ7dMLaZdZrSBFyfLL6PyuHcigP3v9WuL/VAP0AAAAASUVORK5CYII='
      const OLD_SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"-24 -24 144 72\" width=\"144\" height=\"72\" role=\"img\"><title>Old \u00b7 p</title><g transform=\"translate(0 0)\"><path d=\"M0 0H32V24H0Z\" fill=\"#EEF2F8\" stroke=\"#5B6B82\" stroke-width=\"1.5\" stroke-linejoin=\"round\"/><text font-family=\"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif\" font-size=\"14\" text-anchor=\"middle\" fill=\"#1E2A3A\" xml:space=\"preserve\"><tspan x=\"16\" y=\"-19.5\">ol</tspan><tspan x=\"16\" y=\"-1.3\">d</tspan><tspan x=\"16\" y=\"16.9\">o</tspan><tspan x=\"16\" y=\"35.1\">n</tspan><tspan x=\"16\" y=\"53.3\">e</tspan></text></g><g transform=\"translate(64 0)\"><path d=\"M0 0H32V24H0Z\" fill=\"#EEF2F8\" stroke=\"#5B6B82\" stroke-width=\"1.5\" stroke-linejoin=\"round\"/></g><path d=\"M 32 12 L 64 12\" fill=\"none\" stroke=\"#5B6B82\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/><path d=\"M56 16L64 12L56 8\" fill=\"none\" stroke=\"#5B6B82\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><metadata><bento:scene xmlns:bento=\"https://bento.page/ns/draw\">{&quot;format&quot;:&quot;bento/draw&quot;,&quot;version&quot;:1,&quot;router&quot;:2,&quot;title&quot;:&quot;Old&quot;,&quot;pages&quot;:[{&quot;id&quot;:&quot;p&quot;,&quot;name&quot;:&quot;p&quot;,&quot;shapes&quot;:[{&quot;id&quot;:&quot;a&quot;,&quot;kind&quot;:&quot;rect&quot;,&quot;x&quot;:0,&quot;y&quot;:0,&quot;w&quot;:32,&quot;h&quot;:24,&quot;text&quot;:&quot;old one&quot;},{&quot;id&quot;:&quot;b&quot;,&quot;kind&quot;:&quot;rect&quot;,&quot;x&quot;:64,&quot;y&quot;:0,&quot;w&quot;:32,&quot;h&quot;:24},{&quot;id&quot;:&quot;e&quot;,&quot;kind&quot;:&quot;edge&quot;,&quot;from&quot;:{&quot;el&quot;:&quot;a&quot;,&quot;x&quot;:0,&quot;y&quot;:0},&quot;to&quot;:{&quot;el&quot;:&quot;b&quot;,&quot;x&quot;:0,&quot;y&quot;:0}}]}]}</bento:scene></metadata></svg>"
      const earlier = await p.evaluate(async ([png, svg]) => {
        const out = []
        for (const b of [new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: 'image/png' }), new Blob([svg], { type: 'image/svg+xml' })]) {
          const got = await window.bento.addPicture(b)
          out.push([got?.items, got?.glued, window.bento.store.page.shapes.some((x) => x.text === 'old one')])
          if (got) window.bento.store.undo()
        }
        return out
      }, [OLD_PNG, OLD_SVG])
      ok(JSON.stringify(earlier) === '[[3,1,true],[3,1,true]]', `a PNG and an SVG exported by an earlier build still open as shapes (${JSON.stringify(earlier)})`)

      // a hostile drawing: its picture carries its labels as text, and only text
      const HOST = 'x]]></metadata><script>window.__pwned=1</script></bento:scene><img src=https://example.test/a.png onerror="window.__pwned=2">'
      await p.evaluate((HOST) => window.bento.loadDoc(JSON.stringify({ format: 'bento/draw', version: 1, router: 2, title: HOST, pages: [{ id: 'p', name: HOST, shapes: [
        { id: 'h1', kind: 'process', x: 0, y: 0, w: 200, h: 90, text: HOST, fill: 'url(https://example.test/f)' },
        { id: 'h2', kind: 'rect', x: 400, y: 0, w: 200, h: 90, text: 'two' },
        { id: 'he', kind: 'edge', from: { el: 'h1' }, to: { el: 'h2' }, text: HOST },
      ] }] })), HOST)
      await frames(p)
      const els0 = await p.evaluate(() => document.querySelectorAll('script, img, metadata, iframe, object').length)
      const hostile = await p.evaluate(async () => {
        const svg = window.bento.exportSvg()
        return { svg }
      })
      const hp = await asPng({ scale: 1, embed: true })
      const hv = await look(hp.toString('base64'))
      await choose('Add from a picture…', 'hostile.png', 'image/png', hp)
      await p.waitForFunction(() => window.bento.store.page.shapes.length === 6, null, { timeout: 8000 }).catch(() => {})
      const hr = await p.evaluate(() => ({
        texts: window.bento.store.page.shapes.map((x) => x.text), n: window.bento.store.page.shapes.length,
        els: document.querySelectorAll('script, img, metadata, iframe, object').length, pwned: window.__pwned ?? null,
      }))
      ok(hv.w > 100 && hr.n === 6 && hr.texts.filter((x) => x === HOST).length === 4 && hr.els === els0 && hr.pwned === null && !hostile.svg.includes('<script'),
        `a hostile drawing's picture comes back with its labels as text, and makes no element and runs nothing (${hr.n} items, ${els0} → ${hr.els} elements, __pwned ${hr.pwned})`)
      await copySvgWithDrawing(false)
      const hsvg = await p.evaluate(() => {
        const s = window.__clip.filter(([ty]) => ty === 'text/plain' || ty === 'text').at(-1)[1]
        const d = new DOMParser().parseFromString(s, 'image/svg+xml')
        return { bad: !!d.querySelector('parsererror'), scripts: d.getElementsByTagName('script').length, imgs: d.getElementsByTagName('img').length, metas: d.getElementsByTagName('metadata').length, text: d.getElementsByTagNameNS('https://bento.page/ns/draw', 'scene')[0]?.textContent ?? '' }
      })
      ok(!hsvg.bad && hsvg.scripts === 0 && hsvg.imgs === 0 && hsvg.metas === 1 && JSON.parse(hsvg.text).title === HOST,
        `its SVG parses, with one metadata, no script and no img, and the label inside it is text (${JSON.stringify({ ...hsvg, text: hsvg.text.length })})`)

      // too large for a canvas: made smaller, and said
      await p.evaluate(() => window.bento.loadDoc(JSON.stringify({ format: 'bento/draw', version: 1, router: 2, title: 'Wide', pages: [{ id: 'p', name: 'p', shapes: [
        { id: 'a', kind: 'rect', x: 0, y: 0, w: 100, h: 100 }, { id: 'b', kind: 'rect', x: 40000, y: 0, w: 100, h: 100 },
      ] }] })))
      const wide = await look((await asPng({ scale: 3 })).toString('base64'))
      ok(wide.w <= 16384 && wide.w > 8000 && wide.w * wide.h <= 32 * 1024 * 1024, `a drawing 40,000 px wide at 3x is made at most 16,384 px wide (${wide.w} × ${wide.h})`)
    }
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ─────────────────────────────────────────────── W. mermaid and auto-layout
  if (section('W. mermaid and auto-layout')) {
    const { ctx, p, requests, errors } = await fresh()
    const snap = () => p.evaluate(() => JSON.parse(JSON.stringify(window.bento.store.page.shapes)))
    const paste = (text) => p.evaluate((text) => {
      window.bento.canvas.root.focus()
      const dt = new DataTransfer()
      dt.setData('text/plain', text)
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }, text)
    const undo = async () => { await p.evaluate(() => window.bento.canvas.root.focus()); await p.keyboard.press('ControlOrMeta+z'); await frames(p) }
    const before = await snap()
    const imgs0 = await p.evaluate(() => document.querySelectorAll('img, script').length)
    const MERMAID = [
      '%% pasted from a README', 'flowchart TD',
      '  A["<img src=x onerror=window.__pwned=1>"] -->|yes| B{Choose?}',
      '  B --> C[(Store)] & D([Done<br>for now])',
      '  subgraph S [<b>Back</b> end]', '    C --> E[[<script>window.__pwned=2</script>]]', '  end',
    ].join('\n')
    await paste(MERMAID)
    await frames(p)
    // the <b> in the frame's title was dropped, so the import says what it lost
    const listed = await p.waitForSelector('.bkd-card .d-lost', { timeout: 3000 }).then(() => p.evaluate(() => document.querySelector('.d-lost').textContent), () => '')
    ok(/formatting/.test(listed), `the dropped formatting is listed (${listed})`)
    await p.locator('.bkd-card button', { hasText: 'Done' }).click()
    const after = await snap()
    const ids0 = new Set(before.map((x) => x.id))
    const made = after.filter((x) => !ids0.has(x.id))
    const shapesMade = made.filter((x) => x.kind !== 'edge')
    const edgesMade = made.filter((x) => x.kind === 'edge')
    const madeIds = new Set(shapesMade.map((x) => x.id))
    ok(shapesMade.length === 6 && edgesMade.length === 4 && after.length === before.length + 10,
      `a pasted Mermaid flowchart becomes 5 shapes, a frame and 4 connectors, not a note per line (${before.length} → ${after.length}: ${made.map((x) => x.kind).join(',')})`)
    ok(edgesMade.every((e) => madeIds.has(e.from.el) && madeIds.has(e.to.el)), `every connector is glued at both ends to the new shapes (${JSON.stringify(edgesMade.map((e) => [e.from.el, e.to.el]))})`)
    const texts = shapesMade.map((x) => x.text)
    ok(texts.includes('<img src=x onerror=window.__pwned=1>') && texts.includes('<script>window.__pwned=2</script>') && texts.includes('Done\nfor now') && texts.includes('Back end'),
      `labels are plain text: markup kept as characters, <br> a line break, formatting dropped (${JSON.stringify(texts)})`)
    const dom = await p.evaluate((ids) => ({
      imgs: document.querySelectorAll('img, script').length, pwned: window.__pwned ?? null,
      drawn: ids.filter((id) => [...document.querySelectorAll('.d-world .d-item')].some((n) => n.dataset.id === id)).length,
      shown: [...document.querySelectorAll('.d-world .d-item')].map((n) => n.textContent).join(' '),
    }), made.map((x) => x.id))
    ok(dom.imgs === imgs0 && dom.pwned === null && dom.drawn === made.length && dom.shown.includes('<img src=x'),
      `nothing in it became an element or ran, and all ${made.length} items are drawn, the markup as text (img/script ${imgs0} → ${dom.imgs}, __pwned ${dom.pwned}, ${dom.drawn} drawn)`)
    const placed = await p.evaluate(([ids, old]) => {
      const c = window.bento.canvas
      const v = c.viewBox()
      const b = c.contentBounds(new Set(ids))
      const hits = window.bento.store.page.shapes.filter((s) => old.includes(s.id) && s.kind !== 'edge'
        && s.x < b.x + b.w && b.x < s.x + s.w && s.y < b.y + b.h && b.y < s.y + s.h).map((s) => s.id)
      return { inView: b.x >= v.x && b.y >= v.y && b.x + b.w <= v.x + v.w && b.y + b.h <= v.y + v.h, hits, sel: window.bento.store.selection.size }
    }, [made.map((x) => x.id), before.map((x) => x.id)])
    ok(placed.inView && placed.hits.length === 0 && placed.sel === made.length,
      `it lands in sight, on empty paper beside the welcome drawing rather than over it, selected (in view ${placed.inView}; over ${JSON.stringify(placed.hits)}; ${placed.sel} selected)`)
    const a = rectOf(p, shapesMade.find((x) => x.text?.startsWith('<img')).id), bb = rectOf(p, shapesMade.find((x) => x.text === 'Choose?').id)
    const [ra, rb] = [await a, await bb]
    ok(ra && rb && rb.y >= ra.y + ra.h, `top to bottom: the link's target is drawn below its source (${ra?.y.toFixed(0)}+${ra?.h.toFixed(0)} → ${rb?.y.toFixed(0)})`)
    await undo()
    ok(isDeepStrictEqual(await snap(), before), 'one undo takes the whole import back')

    // what it could not carry is listed, as text
    await paste('graph LR\n  A:::hot --> B\n  classDef hot fill:#f00\n  click A "https://example.test/x"\n  this <img src=y> is not mermaid')
    await p.waitForSelector('.bkd-card .d-lost')
    const lost = await p.evaluate(() => [...document.querySelectorAll('.d-lost li')].map((n) => n.textContent))
    ok(lost.some((x) => /style/.test(x)) && lost.some((x) => /click/.test(x)) && lost.some((x) => x.includes('this <img src=y> is not mermaid')),
      `what was lost is listed, an unreadable line quoted as text (${JSON.stringify(lost)})`)
    await p.locator('.bkd-card button', { hasText: 'Done' }).click()
    await undo()
    // ordinary text is still a note per line
    await paste('graph paper is cheap\nsecond thought')
    await frames(p)
    const notes = (await snap()).filter((x) => !ids0.has(x.id))
    ok(notes.length === 2 && notes.every((x) => x.kind === 'sticky'), `text that only starts like Mermaid is pasted as notes, as before (${notes.map((x) => x.kind).join(',')})`)
    await undo()

    // the dialog, and a refusal that changes nothing
    const openDialog = async () => {
      await p.getByRole('button', { name: 'More', exact: true }).click()
      await p.locator('.bkm-item', { hasText: 'Import Mermaid…' }).click()
      await p.waitForSelector('.bkd-card textarea')
    }
    await openDialog()
    await p.locator('.bkd-card textarea').fill('sequenceDiagram\n  A->>B: hi')
    await p.locator('.bkd-card button', { hasText: 'Import' }).click()
    const said = await p.waitForFunction(() => /not a Mermaid flowchart/.test(document.querySelector('.bkd-card .d-err')?.textContent ?? ''), null, { timeout: 3000 }).then(() => true, () => false)
    ok(said && isDeepStrictEqual(await snap(), before), 'another kind of Mermaid diagram is refused in the dialog, in words, and changes nothing')
    await p.locator('.bkd-card textarea').fill('graph LR\n  P[Plan] --> Q[Do] --> R[Check]')
    await p.locator('.bkd-card button', { hasText: 'Import' }).click()
    await frames(p)
    const viaDialog = (await snap()).filter((x) => !ids0.has(x.id))
    const pq = (t) => viaDialog.find((x) => x.text === t)
    ok(viaDialog.length === 5 && pq('Plan').x < pq('Do').x && pq('Do').x < pq('Check').x && pq('Plan').y === pq('Do').y,
      `the dialog imports too, left to right as the text asked (${viaDialog.map((x) => x.text ?? x.kind).join(',')})`)
    await undo()
    ok(isDeepStrictEqual(await snap(), before), 'and that is one undo step as well')

    // Auto-layout: a messy selection, by keyboard
    const mess = await p.evaluate(() => {
      const b = window.bento
      b.store.changeDoc(() => { b.store.page.shapes = [] })
      const ids = [['process', 300, 100, 'one'], ['process', 320, 110, 'two'], ['decision', 500, 600, 'three'], ['process', 200, 900, 'four'], ['process', 260, 1400, 'five']]
        .map(([k, x, y, t]) => b.add(k, x, y, t))
      const lock = b.add('process', 330, 420, 'locked', { locked: true })
      b.connect(ids[0], ids[1]); b.connect(ids[0], ids[2]); b.connect(ids[1], ids[3]); b.connect(ids[2], ids[3]); b.connect(ids[3], ids[4])
      b.select([...ids, lock])
      return { ids, lock }
    })
    await frames(p)
    const beforeTidy = await snap()
    await p.evaluate(() => window.bento.canvas.root.focus())
    await p.keyboard.press('Shift+L')
    await frames(p)
    // everything on screen, so every shape has a node to measure
    await p.evaluate(() => window.bento.fit())
    await frames(p)
    const rects = []
    for (const id of mess.ids) rects.push(await rectOf(p, id))
    const lockAfter = await item(p, mess.lock)
    const overl = []
    const all = [...rects, await rectOf(p, mess.lock)]
    ok(all.every(Boolean), `every tidied shape is drawn after a fit (${all.filter(Boolean).length} of ${all.length})`)
    if (!all.every(Boolean)) throw new Error('W: a tidied shape has no node')
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const r1 = all[i], r2 = all[j]
      if (r1.x < r2.x + r2.w && r2.x < r1.x + r1.w && r1.y < r2.y + r2.h && r2.y < r1.y + r1.h) overl.push(`${i}/${j}`)
    }
    const tool = await p.evaluate(() => window.bento.canvas.tool.t)
    ok(overl.length === 0, `Shift+L tidies the selection: nothing overlaps on screen, the locked shape included (${overl.join(', ')})`)
    ok(rects[1].y >= rects[0].y + rects[0].h && rects[3].y >= rects[1].y + rects[1].h && rects[3].y >= rects[2].y + rects[2].h && rects[4].y >= rects[3].y + rects[3].h,
      `into layers that follow the connectors, top to bottom, the way most of them already ran (${rects.map((r) => r.y.toFixed(0)).join(', ')})`)
    ok(lockAfter.x === beforeTidy.find((x) => x.id === mess.lock).x && lockAfter.y === beforeTidy.find((x) => x.id === mess.lock).y && tool === 'select',
      `the locked shape did not move, and the key did not also pick the connector tool (${tool})`)
    await undo()
    ok(isDeepStrictEqual(await snap(), beforeTidy), 'one undo puts every shape back')
    // and from the menu, left to right
    await p.getByRole('button', { name: 'More', exact: true }).click()
    await p.locator('.bkm-item', { hasText: 'Auto-layout, left to right' }).click()
    await frames(p)
    await p.evaluate(() => window.bento.fit())
    await frames(p)
    const lr = []
    for (const id of mess.ids) lr.push(await rectOf(p, id))
    ok(lr[1].x >= lr[0].x + lr[0].w && lr[3].x >= lr[2].x + lr[2].w && lr[4].x >= lr[3].x + lr[3].w, `the menu tidies left to right (${lr.map((r) => r.x.toFixed(0)).join(', ')})`)
    await undo()
    ok(isDeepStrictEqual(await snap(), beforeTidy), 'and that is one undo step too')
    // pressed in the middle of a drag: the drag is put back, the tidy stands,
    // and the rest of the drag carries nothing off
    await p.evaluate((ids) => { window.bento.select(ids); window.bento.fit(); window.bento.canvas.root.focus() }, mess.ids)
    await frames(p)
    const grab = await midOf(p, mess.ids[2]) // clear of the toast at the foot
    const stepsD = await p.evaluate(() => window.bento.store.undoStack.length)
    await p.mouse.move(grab.x, grab.y)
    await p.mouse.down()
    for (let i = 1; i <= 4; i++) await p.mouse.move(grab.x + i * 15, grab.y + i * 10)
    const during = (await item(p, mess.ids[2])).x !== beforeTidy.find((x) => x.id === mess.ids[2]).x
    await p.keyboard.press('Shift+L')
    await frames(p)
    const mid = await snap()
    for (let i = 5; i <= 8; i++) await p.mouse.move(grab.x + i * 15, grab.y + i * 10)
    await p.mouse.up()
    await frames(p)
    const dragged = await snap()
    const stepsE = await p.evaluate(() => window.bento.store.undoStack.length)
    const carried = mid.filter((a) => { const b = dragged.find((x) => x.id === a.id); return a.kind !== 'edge' && (a.x !== b.x || a.y !== b.y) }).map((a) => a.text)
    ok(during && carried.length === 0 && stepsE === stepsD + 1, `Shift+L in the middle of a drag puts the drag back first: the rest of it moves nothing, and it is one step (dragging ${during}; carried ${JSON.stringify(carried)}; steps ${stepsD} → ${stepsE})`)
    await undo()
    ok(isDeepStrictEqual(await snap(), beforeTidy), 'one undo then puts the page back as it was before the drag')
    // a second press leaves a tidied drawing be: no shape moves, no undo
    // step (a drawing with a loop, of the kind that used to reshuffle)
    await p.evaluate(() => {
      const b = window.bento
      b.store.changeDoc(() => { b.store.page.shapes = [] })
      const ids = [[300, 100], [320, 110], [500, 600], [200, 900], [260, 1400], [900, 50]].map(([x, y], i) => b.add(i % 2 ? 'decision' : 'process', x, y, `n${i}`))
      b.connect(ids[0], ids[1]); b.connect(ids[0], ids[2]); b.connect(ids[1], ids[3]); b.connect(ids[2], ids[3]); b.connect(ids[3], ids[4]); b.connect(ids[4], ids[0])
      b.select([])
      b.canvas.root.focus()
    })
    await frames(p)
    const loopBefore = await snap()
    await p.keyboard.press('Shift+L')
    await frames(p)
    const once = await snap()
    const steps1 = await p.evaluate(() => window.bento.store.undoStack.length)
    await p.keyboard.press('Shift+L')
    await frames(p)
    const twice = await snap()
    const steps2 = await p.evaluate(() => window.bento.store.undoStack.length)
    const shifted = once.filter((a) => { const b = twice.find((x) => x.id === a.id); return a.kind !== 'edge' && (a.x !== b.x || a.y !== b.y) }).map((a) => a.text)
    ok(!isDeepStrictEqual(once, loopBefore) && shifted.length === 0 && steps2 === steps1, `pressed again, Shift+L moves nothing and adds no undo step (moved ${JSON.stringify(shifted)}; steps ${steps1} → ${steps2})`)
    await undo()
    ok(isDeepStrictEqual(await snap(), loopBefore), 'and one undo puts every shape back')

    // ── Auto-layout, the fix pass. It can be found: a More item with its key,
    // and a command a registry can list as it is
    const cmd = await p.evaluate(() => { const c = window.bento.autoLayoutCommand; return { id: c.id, group: c.group, keys: c.keys, title: c.title(), when: c.when(), run: typeof c.run } })
    await p.getByRole('button', { name: 'More', exact: true }).click()
    const listedItem = await p.locator('.bkm-item').filter({ hasText: 'Auto-layout' }).filter({ has: p.locator('.d-more-key', { hasText: /^Shift\+L$/ }) }).count()
    await p.keyboard.press('Escape')
    ok(cmd.id === 'auto-layout' && cmd.group === 'arrange' && isDeepStrictEqual(cmd.keys, ['Shift+L']) && cmd.title === 'Auto-layout' && cmd.when && cmd.run === 'function' && listedItem === 1,
      `Auto-layout is in the More menu with its key, and described as a command: id, title, keys, run (${JSON.stringify(cmd)}; ${listedItem} menu item)`)
    const toastText = () => p.evaluate(() => document.querySelector('.d-toast')?.textContent ?? '')
    // a flow laid out by hand in a U, with nothing selected, is left be
    await p.evaluate(() => {
      const b = window.bento
      b.store.changeDoc(() => { b.store.page.shapes = [] })
      const ids = [[0, 0], [240, 0], [480, 0], [480, 200], [240, 200], [0, 200]].map(([x, y], i) => b.add('process', x + 75, y + 36, `u${i}`))
      for (let i = 0; i < 5; i++) b.connect(ids[i], ids[i + 1])
      b.select([])
      b.fit()
      b.canvas.root.focus()
    })
    await frames(p)
    const uBefore = await snap()
    const uSteps = await p.evaluate(() => window.bento.store.undoStack.length)
    await p.keyboard.press('Shift+L')
    await frames(p)
    const uSaid = await toastText()
    ok(isDeepStrictEqual(await snap(), uBefore) && await p.evaluate(() => window.bento.store.undoStack.length) === uSteps && /Already in order/.test(uSaid),
      `with nothing selected, a flow laid out neatly by hand in a U (3 + 3) is left as it is, no undo step, and the toast says so (${uSaid})`)
    // a long messy chain snakes into lines, in sight; a loose note stays put
    const ch = await p.evaluate(() => {
      const b = window.bento
      b.store.changeDoc(() => { b.store.page.shapes = [] })
      const ids = [[100, 100], [700, 500], [150, 900], [1300, 200], [600, 1200], [1600, 1000]].map(([x, y], i) => b.add('process', x, y, `c${i}`))
      for (let i = 0; i < 5; i++) b.connect(ids[i], ids[i + 1])
      const loose = b.add('sticky', 2400, 100, 'loose')
      b.select([])
      // zoomed in, looking at a corner the result will not fit in
      b.canvas.setCamera({ x: 300, y: 300, z: 2.5 })
      b.canvas.root.focus()
      return { ids, loose }
    })
    await frames(p)
    const chBefore = await snap()
    const z0 = await p.evaluate(() => window.bento.canvas.cam.z)
    await p.keyboard.press('Shift+L')
    await frames(p)
    const chSaid = await toastText()
    const cr = []
    for (const id of ch.ids) cr.push(await rectOf(p, id))
    const view = await p.evaluate(() => { const r = window.bento.canvas.root.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, z: window.bento.canvas.cam.z } })
    ok(cr.every(Boolean) && cr.every((r) => r.x >= view.x && r.y >= view.y && r.x + r.w <= view.x + view.w && r.y + r.h <= view.y + view.h) && view.z < z0,
      `the laid-out chain is brought into view, zoomed out to fit (zoom ${z0} → ${view.z.toFixed(2)}; ${cr.filter(Boolean).length} drawn)`)
    if (!cr.every(Boolean)) throw new Error('W: a laid-out shape has no node, so it is out of view')
    const top = (r) => r.y, cx = (r) => r.x + r.w / 2
    ok(near(top(cr[0]), top(cr[1])) && near(top(cr[1]), top(cr[2])) && near(top(cr[3]), top(cr[4])) && near(top(cr[4]), top(cr[5])) && top(cr[3]) > top(cr[0]) + cr[0].h
      && cx(cr[0]) < cx(cr[1]) && cx(cr[1]) < cx(cr[2]) && cx(cr[5]) < cx(cr[4]) && cx(cr[4]) < cx(cr[3]) && near(cx(cr[2]), cx(cr[3])) && near(cx(cr[0]), cx(cr[5])),
      `a chain of 6 snakes into two lines of 3, the second running back under the first, not one row of 6 (tops ${cr.map((r) => top(r).toFixed(0)).join(',')}; centres ${cr.map((r) => cx(r).toFixed(0)).join(',')})`)
    const chAfter = await snap()
    const turn = chAfter.find((x) => x.kind === 'edge' && x.from.el === ch.ids[2] && x.to.el === ch.ids[3])
    const looseNow = chAfter.find((x) => x.id === ch.loose), looseWas = chBefore.find((x) => x.id === ch.loose)
    ok(turn?.from.side === 'bottom' && turn?.to.side === 'top' && looseNow.x === looseWas.x && looseNow.y === looseWas.y && /Laid out 6 shapes/.test(chSaid),
      `the connector at the turn runs bottom to top, the loose note joined to nothing stays where it was, and the toast counts 6 (${JSON.stringify(turn?.from.side)}→${JSON.stringify(turn?.to.side)}; ${chSaid})`)
    const chSteps = await p.evaluate(() => window.bento.store.undoStack.length)
    await p.keyboard.press('Shift+L')
    await frames(p)
    ok(isDeepStrictEqual(await snap(), chAfter) && await p.evaluate(() => window.bento.store.undoStack.length) === chSteps, 'pressed again, the snake stays as it is')
    // far off at a small zoom: panned to, never zoomed in
    await undo()
    await p.evaluate(() => { window.bento.canvas.setCamera({ x: 6000, y: 6000, z: 0.5 }); window.bento.canvas.root.focus() })
    await p.keyboard.press('Shift+L')
    await frames(p)
    const far = []
    for (const id of ch.ids) far.push(await rectOf(p, id))
    const fz = await p.evaluate(() => window.bento.canvas.cam.z)
    ok(fz === 0.5 && far.every((r) => r && r.x >= view.x && r.y >= view.y && r.x + r.w <= view.x + view.w && r.y + r.h <= view.y + view.h),
      `laid out while the view is elsewhere, the result is panned to at the same zoom, not zoomed in on (zoom ${fz})`)
    // a diagram in a frame that would have to grow over a note not in it is
    // held (grown, the frame would take the note in), and the toast says why
    await p.evaluate(() => {
      const b = window.bento
      const P = (id, x, y, ex = {}) => ({ id, kind: 'process', x, y, w: 150, h: 72, text: id, ...ex })
      const E = (id, a, c) => ({ id, kind: 'edge', from: { el: a, x: 0, y: 0 }, to: { el: c, x: 0, y: 0 } })
      b.store.changeDoc(() => {
        b.store.page.shapes = [{ id: 'F', kind: 'frame', x: 0, y: 0, w: 400, h: 300, text: 'F' },
          P('fa', 20, 20), P('fb', 220, 40), P('fc', 30, 150), P('fd', 230, 180),
          E('f1', 'fa', 'fb'), E('f2', 'fb', 'fc'), E('f3', 'fc', 'fd'), E('f4', 'fa', 'fd'),
          P('below', 40, 340, { kind: 'sticky', w: 80, h: 80 })]
      })
      b.select([])
      b.fit()
      b.canvas.root.focus()
    })
    await frames(p)
    const fBefore = await snap()
    const fSteps = await p.evaluate(() => window.bento.store.undoStack.length)
    const fRects = []
    for (const id of ['F', 'fa', 'fd', 'below']) fRects.push(await rectOf(p, id))
    await p.evaluate(() => window.bento.autoLayout('TB'))
    await frames(p)
    const fSaid = await toastText()
    const fRects2 = []
    for (const id of ['F', 'fa', 'fd', 'below']) fRects2.push(await rectOf(p, id))
    ok(isDeepStrictEqual(await snap(), fBefore) && isDeepStrictEqual(fRects2, fRects) && await p.evaluate(() => window.bento.store.undoStack.length) === fSteps && /frame would have to grow/.test(fSaid),
      `a diagram whose frame would grow over a note not in it is held: nothing moves on screen, no undo step, and the toast says why (${fSaid})`)
    // the Mermaid dialog closed with Escape gives the keyboard back to the canvas
    await openDialog()
    await p.keyboard.press('Escape')
    await frames(p)
    const backTo = await p.evaluate(() => document.activeElement === window.bento.canvas.root)
    ok(backTo && await p.locator('.bkd-card').count() === 0, 'the Import Mermaid dialog closed with Escape returns focus to the canvas')
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ──────────────────────────────────────────────────────────── AF. mind maps
  if (section('AF. mind maps')) {
    const { ctx, p, requests, errors } = await fresh()
    const snap = () => p.evaluate(() => JSON.parse(JSON.stringify(window.bento.store.page.shapes)))
    const typing = () => p.evaluate(() => { const ta = document.querySelector('textarea.d-edit'); return ta && document.activeElement === ta ? ta.value : null })
    const sel = () => p.evaluate(() => [...window.bento.store.selection])
    await p.evaluate(() => {
      const b = window.bento
      b.store.changeDoc(() => { b.store.page.shapes = [] })
      const a = b.add('rect', -700, 0, 'Plain A')
      const c = b.add('rect', -700, 260, 'Plain B')
      b.connect(a, c)
      b.select([])
      // every change from here on, as the page stood after it
      window.__hist = []
      // (a letter typed is announced too, and is no change of its own)
      b.store.on('doc', () => b.store.lastChange.typing || window.__hist.push(JSON.stringify(b.store.page.shapes)))
    })
    const start = await snap()
    await p.getByRole('button', { name: 'More', exact: true }).click()
    await p.locator('.bkm-item', { hasText: 'New mind map' }).click()
    await p.waitForSelector('textarea.d-edit')
    ok((await typing()) === 'Central topic', `"New mind map" makes a root topic, its label open to type over (${JSON.stringify(await typing())})`)
    const rootId = (await sel())[0]
    const root0 = await item(p, rootId)
    // Tab, Tab, Tab, Enter, Enter, typing a label before each
    const LONG = 'Shirts and trousers for the whole week'
    const steps = [['Trip', 'Tab'], ['Pack', 'Tab'], ['Clothes', 'Tab'], ['Socks', 'Enter'], [LONG, 'Enter'], ['Hats', 'Escape']]
    const made = [rootId]
    let opened = true
    for (const [label, key] of steps) {
      await p.keyboard.type(label)
      await p.keyboard.press(key)
      await frames(p)
      if (key === 'Escape') break
      const now = (await sel())[0]
      opened = opened && (await typing()) === '' && !made.includes(now)
      made.push(now)
    }
    ok(opened, 'each Tab and Enter adds a new topic, selected, its empty label open for typing')
    const all = await snap()
    const byText = Object.fromEntries(all.filter((x) => x.kind !== 'edge').map((x) => [x.text, x]))
    const branches = all.filter((x) => x.kind === 'edge' && byText.Trip && made.includes(x.from.el))
    const parentOf = (t) => { const e = branches.find((x) => x.to.el === byText[t]?.id); return all.find((x) => x.id === e?.from.el)?.text }
    const tree = ['Pack', 'Clothes', 'Socks', LONG, 'Hats'].map((t) => `${t}<${parentOf(t)}`)
    ok(isDeepStrictEqual(tree, ['Pack<Trip', 'Clothes<Pack', 'Socks<Clothes', `${LONG}<Clothes`, 'Hats<Clothes']), `the tree asked for, labels typed between the steps (${tree.join(', ')})`)
    ok(branches.length === 5 && branches.every((e) => e.from.side === 'right' && e.to.side === 'left' && e.route === 'curve' && made.includes(e.to.el)),
      `five branches, each glued right side to left side (${branches.map((e) => `${e.from.side}>${e.to.side}`).join(' ')})`)
    const rects = []
    for (const id of made) rects.push(await rectOf(p, id))
    const overl = []
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j]
      if (a && b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) overl.push(`${i}/${j}`)
    }
    ok(rects.every(Boolean) && overl.length === 0, `on screen, no two topics overlap (${overl.join(', ') || 'none'})`)
    const [rT, rP, rC, rS, rL, rH] = rects
    ok(rP.x > rT.x + rT.w && rC.x > rP.x + rP.w && rS.x > rC.x + rC.w && rS.y < rL.y && rL.y < rH.y,
      'on screen, each generation stands right of its parent, and the siblings stand in the order they were made')
    ok(near(rC.y + rC.h / 2, (rS.y + rS.h / 2 + rH.y + rH.h / 2) / 2, 2), 'a parent is centred on its children, on screen')
    ok(byText[LONG].w > byText.Socks.w && rL.w > rS.w + 40, `a long label widened its topic (${byText.Socks.w} → ${byText[LONG].w})`)
    ok(byText.Trip.x === root0.x && byText.Trip.y === root0.y, 'the root never moved')

    // one undo step each: the new root, then each label and each new topic
    // (with the layout it caused) on its own
    const hist = await p.evaluate(() => window.__hist.slice())
    ok(hist.length === 12, `twelve changes: the root, six labels, five topics (${hist.length})`)
    await p.evaluate(() => window.bento.canvas.root.focus())
    let undoneOk = true
    for (let i = hist.length - 2; i >= -1; i--) {
      await p.keyboard.press('ControlOrMeta+z')
      const want = i >= 0 ? JSON.parse(hist[i]) : start
      if (!isDeepStrictEqual(await snap(), want)) { undoneOk = false; console.log(`    undo to change ${i} differs`); break }
    }
    ok(undoneOk, 'twelve undos walk back through every one of them exactly, the layout of each new topic with it')
    for (let i = 0; i < 12; i++) await p.keyboard.press('ControlOrMeta+Shift+z')
    ok(isDeepStrictEqual(await snap(), all), 'and twelve redos bring the whole map back')

    // the pointer: a topic clicked, then the "+" past it, then Tab
    await p.evaluate(() => window.bento.select([]))
    const s0 = await midOf(p, byText.Socks.id)
    await p.mouse.click(s0.x, s0.y)
    await frames(p)
    const plus = await p.evaluate(() => { const b = document.querySelector('.d-mm-add'); if (!b || b.hidden) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, name: b.getAttribute('aria-label') } })
    const rSock = await rectOf(p, byText.Socks.id)
    ok(!!plus && plus.x > rSock.x + rSock.w && near(plus.y, rSock.y + rSock.h / 2, 2) && plus.name === 'Add a child topic (Tab)',
      `a selected topic shows a named "+" just past its right side (${JSON.stringify(plus)})`)
    const n0 = (await snap()).length
    await p.mouse.click(plus.x, plus.y)
    await frames(p)
    const viaPlus = (await sel())[0]
    ok((await snap()).length === n0 + 2 && (await typing()) === '' && (await item(p, viaPlus))?.mind === true,
      'clicking it adds a child topic and its branch, label open')
    await p.keyboard.type('Wool')
    await p.keyboard.press('Escape')
    await frames(p)
    ok((await item(p, viaPlus)).text === 'Wool' && (await p.evaluate(() => document.activeElement === window.bento.canvas.root)), 'Escape commits it and focus is on the canvas')
    await p.keyboard.press('Shift+Tab')
    await frames(p)
    ok(isDeepStrictEqual(await sel(), [byText.Socks.id]), 'Shift+Tab selects the parent')
    await p.keyboard.press('Shift+Tab')
    await frames(p)
    ok(isDeepStrictEqual(await sel(), [byText.Clothes.id]), 'and again, its parent')
    const n1 = (await snap()).length
    await p.keyboard.press('Tab')
    await frames(p)
    ok((await snap()).length === n1 + 2 && (await typing()) === '', 'Tab on a topic chosen that way adds a child')
    await p.keyboard.press('Escape')
    await p.keyboard.press('ControlOrMeta+z')
    await frames(p)
    ok((await snap()).length === n1, 'one undo takes it away again')

    // Delete takes only the topic, as for any shape
    await p.evaluate((id) => { window.bento.select([id]); window.bento.canvas.root.focus() }, byText.Clothes.id)
    await p.keyboard.press('Delete')
    await frames(p)
    const afterDel = await snap()
    ok(!afterDel.some((x) => x.id === byText.Clothes.id) && ['Socks', 'Hats', LONG].every((t) => afterDel.some((x) => x.text === t)), 'Delete on a topic deletes that topic only; its children stay')
    await p.keyboard.press('ControlOrMeta+z')

    // ordinary shapes keep Tab and Enter
    await p.evaluate(() => { window.bento.select([]); window.bento.canvas.root.focus() })
    const pa = (await snap()).find((x) => x.text === 'Plain A')
    await p.evaluate((id) => { window.bento.canvas.reveal(id) }, pa.id)
    await frames(p)
    const m0 = await midOf(p, pa.id)
    await p.mouse.click(m0.x, m0.y)
    await frames(p)
    ok(isDeepStrictEqual(await sel(), [pa.id]), 'an ordinary shape, clicked')
    const count = (await snap()).length
    await p.keyboard.press('Tab')
    await frames(p)
    const next = await item(p, (await sel())[0])
    ok(next && next.id !== pa.id && next.kind !== 'edge' && (await snap()).length === count, `Tab on an ordinary shape (with a connector out of it) walks to the next shape and adds nothing (${next?.text})`)
    await p.evaluate((id) => window.bento.select([id]), pa.id)
    await p.keyboard.press('Enter')
    ok((await typing()) === 'Plain A' && (await snap()).length === count, 'Enter on an ordinary shape still edits its label')
    await p.keyboard.press('Escape')
    // a walk passes through a map: from nothing selected, Tab visits every shape once and adds nothing
    await p.keyboard.press('Escape')
    const shapes = (await snap()).filter((x) => x.kind !== 'edge').length
    const seen = new Set()
    for (let i = 0; i < shapes; i++) { await p.keyboard.press('Tab'); seen.add((await sel())[0]) }
    const count2 = (await snap()).length
    ok(seen.size === shapes && count2 === count, `a Tab walk visits all ${shapes} shapes, topics included, and makes none (${seen.size} visited; ${count} → ${count2} items)`)
    // a topic turned on its side: its "+" stands outside what is drawn, and
    // a new sibling is laid out clear of it, on screen
    const sock = byText.Socks.id
    await p.evaluate((id) => {
      const b = window.bento
      b.store.change(() => { const s = b.store.page.shapes.find((x) => x.id === id); s.w = 200; s.rot = 90 })
      b.select([id]); b.canvas.reveal(id); b.canvas.root.focus()
    }, sock)
    await frames(p)
    const turned = await rectOf(p, sock)
    const plus2 = await p.evaluate(() => { const b = document.querySelector('.d-mm-add'); const r = b.getBoundingClientRect(); return b.hidden ? null : { x: r.x, y: r.y, w: r.width, h: r.height } })
    ok(!!plus2 && plus2.x > turned.x + turned.w && plus2.x < turned.x + turned.w + 40 && near(plus2.y + plus2.h / 2, turned.y + turned.h / 2, 2),
      `a turned topic's "+" stands just past what is drawn, not past where it would be upright (${JSON.stringify(plus2)} vs ${JSON.stringify(turned)})`)
    await p.keyboard.press('Enter')
    await p.keyboard.press('Escape')
    await frames(p)
    const fam = (await snap()).filter((x) => x.kind === 'edge' && x.from.el === byText.Clothes.id).map((x) => x.to.el)
    const famRects = []
    for (const id of fam) famRects.push(await rectOf(p, id))
    const clash = []
    for (let i = 0; i < famRects.length; i++) for (let j = i + 1; j < famRects.length; j++) {
      const a = famRects[i], b = famRects[j]
      if (a && b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) clash.push(`${i}/${j}`)
    }
    ok(fam.length === 4 && famRects.every(Boolean) && clash.length === 0, `a sibling added beside it: no two of the ${fam.length} siblings overlap on screen (${clash.join(', ') || 'none'})`)
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ─────────────────────────────────────────────────────────── Y. freehand ink
  if (section('Y. freehand ink')) {
    const { ctx, p, requests, errors } = await fresh()
    await p.evaluate(() => {
      const d = JSON.parse(window.bento.serialize())
      d.pages = [{ id: 'p-1', name: 'Y', shapes: [
        { id: 'a', kind: 'rect', x: 0, y: 0, w: 140, h: 80 }, { id: 'b', kind: 'ellipse', x: 200, y: 0, w: 140, h: 80 },
        { id: 'c', kind: 'rect', x: 0, y: 400, w: 140, h: 80 },
        // inside the lasso's bounds, outside the lasso
        { id: 'd', kind: 'rect', x: 330, y: 100, w: 40, h: 24 },
        // scripts/test-draw-ink.ts pins these two outlines in node
        { id: 'g1', kind: 'ink', x: 40, y: 900, w: 173.3, h: 97.1, ink: [0, 30, 90, 37, 0, 160, 95, 41, 255, 150, 22, 60, 210, 80, 128], rot: 20 },
        { id: 'g2', kind: 'ink', x: 40, y: 900, w: 173.3, h: 97.1, ink: [0, 30, 90, 37, 0, 160, 95, 41, 255, 150, 22, 60, 210, 80, 128], rot: 20, brush: 'highlighter', sw: 20 },
      ] }]
      window.bento.loadDoc(JSON.stringify(d))
    })
    await frames(p)
    // after the opening view a replaced drawing is given, so it stays
    await p.evaluate(() => window.bento.canvas.setCamera({ x: -100, y: -100, z: 1 }))
    await frames(p)
    const depth = () => p.evaluate(() => window.bento.store.undoDepth)
    const inks = async () => (await items(p)).filter((x) => x.kind === 'ink' && !/^g[12]$/.test(x.id))
    /** the drawn outline of an item, on screen: what the browser painted, not a style */
    const pathRect = (id) => p.evaluate((id) => {
      const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)?.querySelector('path')
      if (!n) return null
      const r = n.getBoundingClientRect(), b = n.getBBox()
      return { x: r.x, y: r.y, w: r.width, h: r.height, bw: b.width, bh: b.height }
    }, id)
    const along = async (pts, steps = 12) => {
      const c = await Promise.all(pts.map((q) => toClient(p, q)))
      await p.mouse.move(c[0].x, c[0].y)
      await p.mouse.down()
      for (let k = 1; k < c.length; k++) for (let i = 1; i <= steps; i++) await p.mouse.move(c[k - 1].x + ((c[k].x - c[k - 1].x) * i) / steps, c[k - 1].y + ((c[k].y - c[k - 1].y) * i) / steps)
      await p.mouse.up()
      await frames(p)
    }

    const golden = await p.evaluate(() => ['g1', 'g2'].map((id) => [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)?.querySelector('path').getAttribute('d') ?? ''))
    const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16)
    ok(hash(golden[0]) === 'db62c8baf42dacb4' && hash(golden[1]) === '034e83ab7260fc50', `in this browser a stored stroke draws the outline node draws, byte for byte (${golden.map(hash)})`)

    // the pen, by its key: one stroke is one item, whose box is the stroke, in one undo step
    await p.mouse.click(...Object.values(await toClient(p, { x: 700, y: 600 })))
    await p.keyboard.press('p')
    const tool = await p.evaluate(() => [window.bento.canvas.tool, !document.querySelector('.d-inkbar').hidden])
    const d0 = await depth()
    await along([{ x: 600, y: 300 }, { x: 800, y: 360 }])
    const made = await inks()
    const s1 = made[0]
    const pad = 4 * 0.8
    const fits = s1 && near(s1.x, 600 - pad, 1) && near(s1.y, 300 - pad, 1) && near(s1.x + s1.w, 800 + pad, 1) && near(s1.y + s1.h, 360 + pad, 1)
    const r1 = s1 ? await pathRect(s1.id) : null
    const box1 = s1 ? await toClient(p, { x: s1.x, y: s1.y }) : null
    ok(tool[0].t === 'ink' && tool[0].brush === 'pen' && tool[1], `P takes the pen and shows the drawing tools (${JSON.stringify(tool)})`)
    ok(made.length === 1 && fits && Array.isArray(s1.ink) && s1.ink.length % 3 === 0 && s1.ink.every(Number.isInteger) && await depth() === d0 + 1,
      `one stroke is one ink item, its box the stroke's bounds, its points whole numbers, in one undo step (${JSON.stringify(s1 && { x: s1.x, y: s1.y, w: s1.w, h: s1.h, n: s1.ink.length / 3 })})`)
    ok(!!r1 && r1.w > 195 && r1.h > 55 && r1.x >= box1.x - 1 && r1.y >= box1.y - 1 && r1.x + r1.w <= box1.x + s1.w + 1 && r1.y + r1.h <= box1.y + s1.h + 1,
      `what is painted spans the stroke and stays inside its box (${JSON.stringify(r1)})`)
    await p.evaluate(() => window.bento.store.undo())
    const undone = (await inks()).length
    await p.evaluate(() => window.bento.store.redo())
    ok(undone === 0 && (await inks()).length === 1, `undo takes the stroke away and redo puts it back (${undone})`)

    // a tap is a dot
    await p.mouse.click(...Object.values(await toClient(p, { x: 1000, y: 100 })))
    await frames(p)
    const dot = (await inks()).find((x) => x.id !== s1.id)
    const dr = dot ? await pathRect(dot.id) : null
    ok(!!dot && dot.ink.length === 3 && !!dr && dr.w > 2 && near(dr.w, dr.h, 0.6), `a tap leaves a round dot (${JSON.stringify([dot?.ink, dr])})`)

    // a pen's pressure is the width: the same line pressed hard and lightly
    const penLine = async (y, pressure) => {
      const pts = await Promise.all([0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => toClient(p, { x: 600 + i * 25, y })))
      await p.evaluate(([pts, pressure]) => {
        const root = window.bento.canvas.root
        const ev = (type, q) => root.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 41, pointerType: 'pen', isPrimary: true, clientX: q.x, clientY: q.y, pressure: type === 'pointerup' ? 0 : pressure, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1 }))
        ev('pointerdown', pts[0])
        for (const q of pts.slice(1)) ev('pointermove', q)
        ev('pointerup', pts[pts.length - 1])
      }, [pts, pressure])
      await frames(p)
      return (await inks()).at(-1)
    }
    const hard = await penLine(500, 1), light = await penLine(560, 0.15)
    const hr = await pathRect(hard.id), lr = await pathRect(light.id)
    ok(hr.bh > 5 && hr.bh > lr.bh * 2 && near(hr.bw, lr.bw, 2) && hard.ink.every((v, i) => i % 3 !== 2 || v === 255) && light.ink.every((v, i) => i % 3 !== 2 || v === 38),
      `a pen pressed hard draws wider than one pressed lightly, the pressure kept in the points (${JSON.stringify([hr, lr])})`)

    // palm rejection: once a pen is in use, a finger on the canvas pans and never draws
    const palm = await p.evaluate(async () => {
      const c = window.bento.canvas, root = c.root, r = root.getBoundingClientRect()
      c.setTool({ t: 'ink', brush: 'pen' })
      const cam0 = { ...c.cam }, n0 = window.bento.store.page.shapes.length
      const ev = (type, x) => root.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 77, pointerType: 'touch', isPrimary: true, clientX: r.left + x, clientY: r.top + 300, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1 }))
      ev('pointerdown', 500)
      for (let i = 1; i <= 5; i++) ev('pointermove', 500 - i * 20)
      ev('pointerup', 400)
      const out = [c.cam.x - cam0.x, window.bento.store.page.shapes.length - n0]
      c.setCamera(cam0)
      return out
    })
    ok(near(palm[0], 100, 0.5) && palm[1] === 0, `with a pen in use, a finger drag with the pen in hand pans the canvas and draws nothing (${JSON.stringify(palm)})`)

    // the highlighter: wide, see-through, written on the stroke
    await p.keyboard.press('m')
    await along([{ x: 600, y: 700 }, { x: 800, y: 700 }])
    const hl = (await inks()).at(-1)
    const hlOp = await p.evaluate((id) => [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)?.querySelector('path').getAttribute('opacity'), hl.id)
    ok(hl.brush === 'highlighter' && hl.sw === 20 && /^#/.test(hl.stroke) && hlOp === '0.4' && (await pathRect(hl.id)).bh > 18, `M takes the highlighter: a wide, see-through stroke (${JSON.stringify([hl.brush, hl.sw, hl.stroke, hlOp])})`)

    // a click selects a stroke on its line, never anywhere in its box
    await p.keyboard.press('v')
    await p.mouse.click(...Object.values(await toClient(p, { x: 700, y: 330 })))
    await frames(p)
    const onLine = await p.evaluate(() => [...window.bento.store.selection])
    await p.keyboard.press('Escape')
    await p.mouse.click(...Object.values(await toClient(p, { x: 620, y: 352 })))
    await frames(p)
    const offLine = await p.evaluate(() => [...window.bento.store.selection])
    ok(isDeepStrictEqual(onLine, [s1.id]) && offLine.length === 0, `a click on the line selects the stroke, one inside its box but off the line does not (${JSON.stringify([onLine, offLine])})`)

    // resizing the box scales the stroke
    await p.mouse.click(...Object.values(await toClient(p, { x: 700, y: 330 })))
    await frames(p)
    const before = await pathRect(s1.id)
    const d1 = await depth()
    await drag(p, await toClient(p, { x: s1.x + s1.w, y: s1.y + s1.h }), await toClient(p, { x: s1.x + s1.w + 100, y: s1.y + s1.h + 60 }))
    const grown = await item(p, s1.id)
    const after = await pathRect(s1.id)
    ok(near(grown.w, s1.w + 100, 1) && near(grown.h, s1.h + 60, 1) && JSON.stringify(grown.ink) === JSON.stringify(s1.ink) && near(after.w - before.w, 100, 3) && near(after.h - before.h, 60, 3) && await depth() === d1 + 1,
      `dragging a corner scales the drawn stroke with its box, points untouched, in one step (${JSON.stringify([before, after])})`)
    await p.evaluate(() => window.bento.store.undo())
    await p.keyboard.press('Escape')

    // the eraser takes the strokes it crosses, and only strokes, in one step
    const n1 = (await items(p)).length
    await p.keyboard.press('p')
    await along([{ x: 60, y: 300 }, { x: 60, y: 380 }])
    await along([{ x: 100, y: 300 }, { x: 100, y: 380 }])
    await along([{ x: 300, y: 300 }, { x: 300, y: 380 }])
    const three = (await inks()).slice(-3).map((x) => x.id)
    const d2 = await depth()
    await p.keyboard.press('x')
    const fading = []
    // across the first two strokes, then down into the rectangle 'c'
    const c = [await toClient(p, { x: 20, y: 340 }), await toClient(p, { x: 140, y: 350 }), await toClient(p, { x: 70, y: 440 })]
    await p.mouse.move(c[0].x, c[0].y)
    await p.mouse.down()
    for (let k = 1; k < c.length; k++) for (let i = 1; i <= 10; i++) await p.mouse.move(c[k - 1].x + ((c[k].x - c[k - 1].x) * i) / 10, c[k - 1].y + ((c[k].y - c[k - 1].y) * i) / 10)
    fading.push(...await p.evaluate(() => [...document.querySelectorAll('.d-erasing')].map((n) => n.dataset.id).sort()), await items(p).then((x) => x.length))
    await p.mouse.up()
    await frames(p)
    const left = (await items(p)).map((x) => x.id)
    ok(!left.includes(three[0]) && !left.includes(three[1]) && left.includes(three[2]) && left.includes('c') && await depth() === d2 + 1 && isDeepStrictEqual(fading, [...three.slice(0, 2).sort(), n1 + 3]),
      `X erases the two strokes it crossed, not the one it missed or the rectangle under it, in one step, and nothing before release (${JSON.stringify([three, fading])})`)
    await p.evaluate(() => window.bento.store.undo())
    ok((await items(p)).length === n1 + 3, 'one undo brings both back')

    // Escape puts a stroke being drawn back: nothing is made
    await p.keyboard.press('p')
    const d3 = await depth(), n3 = (await items(p)).length
    const e0 = await toClient(p, { x: 900, y: 300 })
    await p.mouse.move(e0.x, e0.y)
    await p.mouse.down()
    for (let i = 1; i <= 6; i++) await p.mouse.move(e0.x + i * 10, e0.y + i * 4)
    await p.keyboard.press('Escape')
    await p.mouse.up()
    await frames(p)
    ok((await items(p)).length === n3 && await depth() === d3, 'Escape during a stroke leaves nothing behind')

    // a gesture belongs to the page it began on: turning the page while the
    // pen or the eraser is down (a finger on a page tab, an undone page)
    // puts it back, and nothing lands on the other page
    const pageTurn = async (key, from, to) => {
      await p.keyboard.press(key)
      const a = await toClient(p, from), b = await toClient(p, to)
      await p.mouse.move(a.x, a.y)
      await p.mouse.down()
      for (let i = 1; i <= 6; i++) await p.mouse.move(a.x + ((b.x - a.x) * i) / 12, a.y + ((b.y - a.y) * i) / 12)
      await p.evaluate(() => { const s = window.bento.store; s.changeDoc(() => { s.doc.pages.push({ id: 'p-turn', name: 'turn', shapes: [] }) }); s.openPage('p-turn') })
      for (let i = 7; i <= 12; i++) await p.mouse.move(a.x + ((b.x - a.x) * i) / 12, a.y + ((b.y - a.y) * i) / 12)
      await p.mouse.up()
      await frames(p)
      const there = await p.evaluate(() => window.bento.store.page.shapes.length)
      const fading = await p.evaluate(() => document.querySelectorAll('.d-erasing').length)
      await p.evaluate(() => window.bento.store.undo())
      await p.evaluate(() => window.bento.store.openPage('p-1'))
      await frames(p)
      return [there, fading, await p.evaluate(() => window.bento.store.doc.pages.length)]
    }
    const n4 = (await items(p)).length, d4 = await depth()
    const turnPen = await pageTurn('p', { x: 900, y: 300 }, { x: 1000, y: 340 })
    const crossed = (await inks()).slice(-3, -2)[0]?.id
    const turnErase = await pageTurn('x', { x: 20, y: 340 }, { x: 140, y: 350 })
    const kept4 = (await items(p)).map((x) => x.id)
    ok(isDeepStrictEqual(turnPen, [0, 0, 1]) && isDeepStrictEqual(turnErase, [0, 0, 1]) && kept4.length === n4 && kept4.includes(crossed) && await depth() === d4,
      `turning the page during a stroke or an eraser drag puts the gesture back: nothing lands on the new page or leaves the old one (${JSON.stringify([turnPen, turnErase, crossed, kept4.length, n4])})`)

    // the lasso takes what it goes round, and hands over to Select
    await p.keyboard.down('Shift')
    await p.keyboard.press('V')
    await p.keyboard.up('Shift')
    const loop = []
    for (let i = 0; i <= 24; i++) {
      // an ellipse around a and b, clear of c and of every stroke
      const t = (i / 24) * 2 * Math.PI
      loop.push({ x: 170 + 230 * Math.cos(t), y: 40 + 90 * Math.sin(t) })
    }
    const lt = await p.evaluate(() => window.bento.canvas.tool.t)
    await along(loop, 3)
    const lassoed = await p.evaluate(() => [[...window.bento.store.selection].sort(), window.bento.canvas.tool.t])
    ok(lt === 'lasso' && isDeepStrictEqual(lassoed, [['a', 'b'], 'select']), `Shift+V lassos the two shapes it goes round, and nothing else (${JSON.stringify([lt, lassoed])})`)

    // what is saved, exported and opened again keeps the ink
    const svg = await p.evaluate(() => window.bento.exportSvg())
    const ds = await p.evaluate((id) => [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)?.querySelector('path').getAttribute('d'), s1.id)
    const saved = await p.evaluate(() => window.bento.file())
    const still = /<div data-bento-preview[\s\S]*?<script data-bento-preview/.exec(saved)?.[0] ?? ''
    const file = join(dir, 'ink.bento.html')
    writeFileSync(file, saved)
    const want = await p.evaluate(() => JSON.stringify(window.bento.doc.pages))
    const q = await fresh(pathToFileURL(file).href)
    ok(!!ds && svg.includes(ds) && still.includes(ds) && await q.p.evaluate(() => JSON.stringify(window.bento.doc.pages)) === want && gate(file).code === 0,
      'the stroke is the same path in the SVG export and the file still, and the saved file opens with every stroke as it was')
    ok([...requests, ...q.requests].length === 0 && [...errors, ...q.errors].length === 0, `no request and no page error (${JSON.stringify([requests, errors, q.errors])})`)
    await q.ctx.close()
    await ctx.close()
  }

  // ─────────────────────────────────────────────────────────────── Z. pictures
  if (section('Z. pictures')) {
    const { ctx, p, requests, errors } = await fresh()
    // a picture made in the page: a PNG of w x h, `seed` drawn into it; noise makes one that does not compress
    const make = (w, h, seed, noise = false) => p.evaluate(async ([w, h, seed, noise]) => {
      const c = document.createElement('canvas')
      c.width = w; c.height = h
      const g = c.getContext('2d')
      g.fillStyle = `hsl(${seed * 47 % 360} 70% 55%)`
      g.fillRect(0, 0, w, h)
      g.fillStyle = '#fff'
      g.fillRect(w * 0.1, h * 0.1, w * 0.3, h * 0.3)
      if (noise) {
        const d = g.getImageData(0, 0, w, h)
        let x = seed * 2654435761 >>> 0
        for (let i = 0; i < d.data.length; i += 4) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; d.data[i] = x & 255; d.data[i + 1] = (x >> 8) & 255; d.data[i + 2] = (x >> 16) & 255 }
        g.putImageData(d, 0, 0)
      }
      const b = await new Promise((r) => c.toBlob(r, 'image/png'))
      window.__made = window.__made || []
      window.__made.push(new File([b], `picture-${seed}.png`, { type: 'image/png' }))
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()))
      return { i: window.__made.length - 1, size: b.size, key: 'sha256-' + [...hash].map((v) => v.toString(16).padStart(2, '0')).join('') }
    }, [w, h, seed, noise])
    const pictures = (q = p) => q.evaluate(() => window.bento.store.page.shapes.filter((s) => s.kind === 'image').map((s) => JSON.parse(JSON.stringify(s))))
    const assets = (q = p) => q.evaluate(() => Object.keys(window.bento.doc.assets ?? {}))
    const depth = () => p.evaluate(() => window.bento.store.undoDepth)
    /** paste `files` (indexes into __made) and/or text the way a browser hands a paste over */
    const paste = (q, idx, text = '') => q.evaluate(([idx, text]) => {
      window.bento.canvas.root.focus()
      const dt = new DataTransfer()
      for (const i of idx) dt.items.add(window.__made[i])
      if (text) dt.setData('text/plain', text)
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }, [idx, text])
    const until = (q, n) => q.waitForFunction((n) => window.bento.store.page.shapes.filter((s) => s.kind === 'image').length === n, n, { timeout: 15000 }).then(() => frames(q))
    /** what a picture's node shows: its box on screen, and its <image> */
    const shown = (q, id) => q.evaluate((id) => {
      const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)
      const im = n?.querySelector('image')
      const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height } }
      return n ? { box: r(n), image: im ? r(im) : null, href: im?.getAttribute('href') ?? null } : null
    }, id)
    const naturalOf = (q, key) => q.evaluate(async (key) => {
      const img = new Image()
      img.src = window.bento.doc.assets[key]
      await img.decode()
      return { w: img.naturalWidth, h: img.naturalHeight, type: window.bento.doc.assets[key].slice(5, window.bento.doc.assets[key].indexOf(';')) }
    }, key)

    await p.evaluate(() => { window.bento.store.change(() => { window.bento.store.page.shapes.length = 0 }); window.bento.canvas.setCamera({ x: -720, y: -450, z: 1 }) })
    await frames(p)

    // pasted: one picture, kept once by the hash of its bytes, drawn at its size in the middle of the view
    const a = await make(300, 200, 1)
    const d0 = await depth()
    await paste(p, [a.i])
    await until(p, 1)
    const [one] = await pictures()
    const keys1 = await assets()
    const s1 = await shown(p, one.id)
    const mid = await toClient(p, await p.evaluate(() => { const v = window.bento.canvas.viewBox(); return { x: v.x + v.w / 2, y: v.y + v.h / 2 } }))
    ok(one.src === a.key && keys1.length === 1 && keys1[0] === a.key && one.w === 300 && one.h === 200 && await depth() === d0 + 1,
      `a pasted PNG is one picture, its src the SHA-256 of its bytes, kept once, at its own size, in one undo step (${JSON.stringify([one, keys1])})`)
    ok(s1 && near(s1.box.w, 300) && near(s1.box.h, 200) && s1.image && near(s1.image.w, 300) && near(s1.image.h, 200) && near(s1.box.x + 150, mid.x) && near(s1.box.y + 100, mid.y) && /^blob:/.test(s1.href),
      `it is drawn, measured on screen, 300 x 200 in the middle of the view, from a blob: URL (${JSON.stringify(s1)})`)
    ok(await p.evaluate(() => [...window.bento.store.selection].length) === 1, 'and it is selected')

    // pasted again: a second picture, the same bytes kept once
    await paste(p, [a.i])
    await until(p, 2)
    const two = await pictures()
    ok(two.length === 2 && two[1].src === a.key && (await assets()).length === 1 && await depth() === d0 + 2, `the same bytes pasted again add a picture and reuse the asset (${(await assets()).length} kept)`)

    // dropped: two files land in a row around the point they were dropped at, as one step
    const b = await make(200, 100, 2), c = await make(100, 100, 3)
    const at = await toClient(p, { x: -200, y: 260 })
    const d1 = await depth()
    await p.evaluate(([idx, x, y]) => {
      const dt = new DataTransfer()
      for (const i of idx) dt.items.add(window.__made[i])
      const root = window.bento.canvas.root
      root.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true }))
      root.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true }))
    }, [[b.i, c.i], at.x, at.y])
    await until(p, 4)
    const dropped = (await pictures()).slice(2)
    const row = dropped.length === 2 && dropped[0].y + dropped[0].h / 2 === 260 && dropped[1].y + dropped[1].h / 2 === 260 && dropped[1].x > dropped[0].x + dropped[0].w
      && near((dropped[0].x + dropped[1].x + dropped[1].w) / 2, -200, 1)
    ok(row && dropped[0].src === b.key && dropped[1].src === c.key && (await assets()).length === 3 && await depth() === d1 + 1, `two dropped files land in a row centred where they were dropped, in one step (${JSON.stringify(dropped.map((s) => [s.x, s.y, s.w, s.h]))})`)
    await p.evaluate(() => window.bento.store.undo())
    await frames(p)
    ok((await pictures()).length === 2, 'one undo takes both away')
    await p.evaluate(() => window.bento.store.redo())
    await frames(p)

    // too big: a 3000 x 1500 photo is kept at 2048 x 1024 and placed at 640 x 320
    const big = await make(3000, 1500, 4, true)
    await paste(p, [big.i])
    await until(p, 5)
    const huge = (await pictures())[4]
    const nat = await naturalOf(p, huge.src)
    const toast = await p.locator('.d-toast').textContent()
    ok(nat.w === 2048 && nat.h === 1024 && huge.w === 640 && huge.h === 320 && huge.src !== big.key && /smaller/.test(toast),
      `a picture longer than 2,048 px is kept at 2,048 (natural ${nat.w} x ${nat.h}, ${nat.type}), placed at ${huge.w} x ${huge.h}, and the person is told (${JSON.stringify(toast)})`)
    const kb = await p.evaluate((k) => window.bento.doc.assets[k].length * 0.75 / 1024, huge.src)
    ok(kb < big.size / 1024 && kb <= 8192, `and it is smaller than it came (${Math.round(big.size / 1024)} KB → ${Math.round(kb)} KB)`)

    // an SVG is cleaned and turned into a PNG: its script never runs, its addresses are never asked for
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="120" height="60" onload="window.__pwned=1">
      <script>window.__pwned=2</script><rect width="120" height="60" fill="#2F6FED"/>
      <image href="https://example.com/beacon.png" width="10" height="10"/><image xlink:href="http://example.com/b2.png" width="10" height="10"/>
      <foreignObject width="50" height="50"><iframe xmlns="http://www.w3.org/1999/xhtml" src="javascript:parent.__pwned=3"></iframe></foreignObject>
      <rect width="10" height="10" style="fill:url(https://example.com/f.svg#x)"/><a href="javascript:window.__pwned=4"><text y="40">hi</text></a></svg>`
    const si = await p.evaluate((svg) => window.__made.push(new File([svg], 'hostile.svg', { type: 'image/svg+xml' })) - 1, svg)
    await paste(p, [si])
    await until(p, 6)
    const fromSvg = (await pictures())[5]
    const sv = await naturalOf(p, fromSvg.src)
    const kept = await p.evaluate(() => Object.values(window.bento.doc.assets).map((v) => v.slice(0, 30)))
    ok(sv.type === 'image/png' && sv.w === 1024 && sv.h === 512 && fromSvg.w === 640 && fromSvg.h === 320 && kept.every((v) => !/svg/.test(v)) && await p.evaluate(() => window.__pwned) === undefined,
      `an SVG is kept as a PNG drawn from it (${sv.type}, ${sv.w} x ${sv.h}); no SVG is kept and nothing in it ran (${JSON.stringify(kept)})`)

    // not a picture: refused, said, nothing changes
    const n5 = (await items(p)).length
    const hi = await p.evaluate(() => window.__made.push(new File(['<html><script>parent.__pwned=5</script></html>'], 'page.png', { type: 'image/png' })) - 1)
    await paste(p, [hi])
    await p.waitForFunction(() => /not a picture/.test(document.querySelector('.d-toast')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => {})
    ok((await items(p)).length === n5 && /not a picture/.test(await p.locator('.d-toast').textContent()) && await p.evaluate(() => window.__pwned) === undefined, 'a file named .png that is not one is refused, and the person is told')

    // its proportions are kept while it is resized; Shift frees them
    const resize = async (id, by, shift) => {
      await p.evaluate((id) => { window.bento.select([id]); window.bento.canvas.root.focus() }, id)
      await frames(p)
      const s = await item(p, id)
      const corner = await toClient(p, { x: s.x + s.w, y: s.y + s.h })
      if (shift) await p.keyboard.down('Shift')
      await drag(p, corner, { x: corner.x + by.x, y: corner.y + by.y }, 6)
      if (shift) await p.keyboard.up('Shift')
      return item(p, id)
    }
    await p.evaluate(() => window.bento.canvas.setCamera({ x: -720, y: -450, z: 1 }))
    const r0 = await item(p, one.id)
    const r1 = await resize(one.id, { x: 120, y: 10 }, false)
    const r2 = await resize(one.id, { x: 0, y: 90 }, true)
    ok(Math.abs(r1.w / r1.h - 1.5) < 0.02 && r1.w > r0.w && r1.x === r0.x && r1.y === r0.y, `a corner drag keeps 3:2 and the opposite corner (${[r0.w, r0.h]} → ${[r1.w, r1.h]})`)
    ok(near(r2.w, r1.w, 0.01) && r2.h > r1.h + 40, `with Shift the proportions are free (${[r1.w, r1.h]} → ${[r2.w, r2.h]})`)
    const crop = await shown(p, one.id)
    ok(crop && near(crop.image.w, r2.w) && near(crop.image.h, r2.h), 'the picture still fills its box: it is cut to it, never spilt over it')

    // chosen from the menu
    const chooser = p.waitForEvent('filechooser')
    await p.locator('.d-bar .bkm-trigger[aria-label="Shapes"]').click()
    await p.getByRole('menuitem', { name: 'Image…' }).click()
    const fc = await chooser
    const gif = Buffer.from('R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=', 'base64')
    await fc.setFiles([{ name: 'dot.gif', mimeType: 'image/gif', buffer: gif }])
    await until(p, 7)
    const g = (await pictures())[6]
    const gk = 'sha256-' + (await import('node:crypto')).createHash('sha256').update(gif).digest('hex')
    ok(fc.isMultiple() && g.src === gk && await p.evaluate((k) => window.bento.doc.assets[k].startsWith('data:image/gif;base64,'), gk), 'Shapes → Image… chooses files; a small GIF is kept byte for byte')

    // the SVG export holds every picture whole and refers to nothing outside it
    const out = await p.evaluate(() => window.bento.exportSvg())
    const hrefs = [...out.matchAll(/<image href="([^"]*)"/g)].map((m) => m[1])
    ok(hrefs.length === 7 && hrefs.every((h) => /^data:image\/(png|gif|webp|jpeg);base64,/.test(h)) && !/blob:|https?:\/\/(?!www\.w3\.org\/2000\/svg")/.test(out),
      `the SVG export draws all ${hrefs.length} pictures from data: URLs, and has no blob: or outside address`)

    // copied into another drawing: the pictures come with their items
    await p.evaluate(() => window.bento.select([window.bento.store.page.shapes.find((s) => s.kind === 'image').id]))
    const clip = await p.evaluate(() => window.bento.canvas.copyText())
    const other = await fresh()
    await other.p.evaluate(() => { window.__made = [] })
    // with a genuine picture added to the clip that none of its items shows
    const stuffed = JSON.parse(clip)
    stuffed.assets[b.key] = await p.evaluate((k) => window.bento.doc.assets[k], b.key)
    await paste(other.p, [], JSON.stringify(stuffed))
    await until(other.p, 1)
    const op = (await pictures(other.p))[0]
    const got = await shown(other.p, op.id)
    ok(op.src === a.key && (await assets(other.p)).includes(a.key) && got?.image && /^blob:/.test(got.href), 'copied and pasted into another drawing, a picture brings its bytes, and is drawn there')
    ok(JSON.stringify(await assets(other.p)) === JSON.stringify([a.key]), 'and only the pictures its items show: one the clip carries but nothing shows is not taken')
    const forged = JSON.parse(clip)
    forged.assets = { [a.key]: await p.evaluate((k) => window.bento.doc.assets[k], b.key) }
    const o2 = await fresh()
    await paste(o2.p, [], JSON.stringify(forged))
    await until(o2.p, 1)
    ok((await assets(o2.p)).length === 0 && (await shown(o2.p, (await pictures(o2.p))[0].id)).image === null, 'a paste whose bytes do not hash to their key brings no picture: the item shows an empty frame')
    await other.ctx.close()
    await o2.ctx.close()

    // saved and opened again: every picture is there and drawn; what nothing names is not saved
    await p.evaluate(([orphan]) => { window.bento.doc.assets[orphan.k] = orphan.v }, [{ k: `sha256-${'0'.repeat(64)}`, v: await p.evaluate((k) => window.bento.doc.assets[k], c.key) }])
    const deleted = (await pictures())[3]
    await p.evaluate((id) => { window.bento.select([id]); window.bento.canvas.deleteSelection() }, deleted.id)
    const file = join(dir, 'pictures.bento.html')
    writeFileSync(file, await p.evaluate(() => window.bento.file()))
    const saved = JSON.parse(blockOf(readFileSync(file, 'utf8')))
    ok(!saved.assets[`sha256-${'0'.repeat(64)}`] && (await assets()).includes(c.key) && Object.keys(saved.assets).every((k) => JSON.stringify(saved.pages).includes(k)), 'a save writes no picture that nothing names; the open drawing keeps them for undo')
    const re = await fresh(pathToFileURL(file).href)
    await frames(re.p)
    await re.p.evaluate(() => window.bento.fit())
    await frames(re.p)
    const back = await pictures(re.p)
    const drawn = []
    for (const s of back) drawn.push(await shown(re.p, s.id))
    const z = await re.p.evaluate(() => window.bento.canvas.cam.z)
    ok(back.length === 6 && back.every((s, i) => drawn[i]?.image && /^blob:/.test(drawn[i].href) && near(drawn[i].image.w, s.w * z, 1) && near(drawn[i].image.h, s.h * z, 1)),
      `opened again, all ${back.length} pictures are there and drawn at their size (${JSON.stringify(drawn.map((d) => d && [Math.round(d.image?.w ?? 0), Math.round(d.image?.h ?? 0)]))})`)
    const decoded = await re.p.evaluate(() => Promise.all([...document.querySelectorAll('.d-world image')].map((im) => new Promise((r) => {
      const i = new Image(); i.onload = () => r(i.naturalWidth > 0); i.onerror = () => r(false); i.src = im.getAttribute('href')
    }))))
    ok(decoded.length === 6 && decoded.every(Boolean), 'and every one of them decodes')
    await re.ctx.close()

    // hostile pictures in a file: nothing dangerous is drawn, no handler, nothing asked of the network
    const bad = await p.evaluate(() => {
      const d = JSON.parse(window.bento.serialize())
      const k = (c) => 'sha256-' + c.repeat(64)
      const pic = (id, src, x) => ({ id, kind: 'image', x, y: 0, w: 100, h: 80, src })
      d.assets = {
        [k('a')]: 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" onload="parent.__pwned=6"><script>parent.__pwned=7</script></svg>'),
        [k('b')]: 'data:text/html;base64,' + btoa('<script>parent.__pwned=8</script>'),
        [k('c')]: 'https://example.com/tracker.png',
        [k('d')]: 'javascript:parent.__pwned=9',
        [k('e')]: 'data:image/png;base64,iVBORw0KGgo="onload="parent.__pwned=10',
      }
      d.pages = [{ id: 'p-1', name: 'P', shapes: [
        pic('j', 'javascript:parent.__pwned=11', 0), pic('h', 'http://example.com/a.png', 120), pic('q', `${k('a')}"onload="parent.__pwned=12`, 240),
        pic('a', k('a'), 360), pic('b', k('b'), 480), pic('c', k('c'), 600), pic('d', k('d'), 720), pic('e', k('e'), 840),
      ] }]
      window.bento.loadDoc(JSON.stringify(d))
      return d.pages[0].shapes.length
    })
    await frames(p)
    await p.evaluate(() => window.bento.fit())
    await frames(p)
    await p.waitForTimeout(300)
    const scan = await p.evaluate(() => {
      // Integration (draw-collab-ui): the world also holds the presence layer,
      // an empty div for other people's selections; it draws nothing from
      // the file (section Xb holds it to that), so the scan is of the drawing
      const all = [...document.querySelectorAll('.d-world *')].filter((n) => !n.closest('.d-peers'))
      return {
        nodes: document.querySelectorAll('.d-world .d-item').length,
        images: all.filter((n) => n.localName === 'image').length,
        handlers: all.flatMap((n) => [...n.attributes]).filter((a) => /^on/i.test(a.name)).length,
        hrefs: all.flatMap((n) => [...n.attributes]).filter((a) => /href|src/i.test(a.name)).length,
        // (a <title> that is only words is the tooltip of an empty frame)
        foreign: all.filter((n) => !['svg', 'g', 'path', 'rect', 'text', 'tspan', 'image'].includes(n.localName) && !(n.localName === 'title' && !n.children.length && !n.attributes.length)).map((n) => n.localName),
        pwned: window.__pwned,
      }
    })
    const exp = await p.evaluate(() => window.bento.exportSvg())
    ok(bad === 8 && scan.nodes === 8 && scan.images === 0 && scan.hrefs === 0 && scan.handlers === 0 && scan.foreign.length === 0 && scan.pwned === undefined && !/<image|javascript:|text\/html|svg\+xml|example\.com/.test(exp),
      `8 hostile pictures (javascript:, http:, a quote, SVG, HTML, an address and a broken PNG as assets) draw empty frames: no image, href, handler or script, here or in the export (${JSON.stringify(scan)})`)

    // a picture that lands while a shape is being dragged: the drag is put back first, so the
    // picture's step holds only the picture, Escape leaves the shape where it was, and redo never moves it
    await p.evaluate(() => {
      const S = window.bento.store
      S.change(() => { S.page.shapes.length = 0; S.page.shapes.push({ id: 'held', kind: 'rect', x: 0, y: 0, w: 100, h: 60 }) })
      window.bento.canvas.setCamera({ x: -720, y: -450, z: 1 })
      window.bento.select([])
    })
    await frames(p)
    const grip = await toClient(p, { x: 50, y: 30 })
    await p.mouse.move(grip.x, grip.y)
    await p.mouse.down()
    for (let k = 1; k <= 5; k++) await p.mouse.move(grip.x + 40 * k, grip.y + 20 * k)
    const midway = await item(p, 'held')
    const late = await make(40, 40, 11)
    await p.evaluate((i) => window.bento.addPictures([window.__made[i]], { x: 500, y: 500 }), late.i)
    await p.keyboard.press('Escape')
    await p.mouse.up()
    await frames(p)
    const held = await item(p, 'held')
    await p.evaluate(() => window.bento.store.undo())
    const heldUndone = await item(p, 'held')
    const gone = (await pictures()).length
    await p.evaluate(() => window.bento.store.redo())
    await frames(p)
    const heldRedone = await item(p, 'held')
    ok(midway.x === 200 && held.x === 0 && held.y === 0 && heldUndone.x === 0 && gone === 0 && heldRedone.x === 0 && heldRedone.y === 0 && (await pictures()).length === 1,
      `a picture that lands mid-drag puts the drag back first: its step holds only the picture (dragged to ${midway.x}, then ${held.x}, undone ${heldUndone.x}, redone ${heldRedone.x})`)

    // a turned picture's caption is found where it is drawn: a click on it selects the picture
    const capId = await p.evaluate(() => {
      const S = window.bento.store
      const s = S.page.shapes.find((x) => x.kind === 'image')
      S.change(() => { S.page.shapes = S.page.shapes.filter((x) => x === s); Object.assign(s, { x: -150, y: -50, w: 300, h: 100, rot: 180, text: 'A caption that is clicked' }) })
      window.bento.select([])
      return s.id
    })
    await frames(p)
    const capAt = await p.evaluate(() => { const r = document.querySelector('.d-world text').getBoundingClientRect(); return { x: r.x + r.width * 0.2, y: r.y + r.height / 2, top: r.y } })
    const picTop = (await shown(p, capId)).box.y
    await p.mouse.click(capAt.x, capAt.y)
    await frames(p)
    ok(capAt.top < picTop && JSON.stringify(await p.evaluate(() => [...window.bento.store.selection])) === JSON.stringify([capId]),
      'a click on the caption of a picture turned upside down (drawn above it) selects the picture')

    // a moving picture over 1 MB is kept as it came: drawn onto a canvas it would keep one frame
    const apng = apngOf(600, 600, 2)
    const moving = await p.evaluate(async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
      const [id] = await window.bento.addPictures([new File([bytes], 'moving.png', { type: 'image/png' })], { x: 0, y: 400 })
      const s = window.bento.store.page.shapes.find((x) => x.id === id)
      return { kept: window.bento.doc.assets[s.src] === 'data:image/png;base64,' + b64, w: s.w, h: s.h }
    }, apng.toString('base64'))
    ok(apng.length > 1024 * 1024 && moving.kept && moving.w === 600 && moving.h === 600, `an animated PNG of ${Math.round(apng.length / 1024)} KB is kept byte for byte, still moving (${JSON.stringify(moving)})`)

    {
      // where a paste lands: under the pointer when it was just over empty
      // paper; with the pointer away, on a free spot, never over the drawing
      const diagram = await p.evaluate(() => {
        const S = window.bento.store
        S.change(() => { S.page.shapes = [{ id: 'dg', kind: 'process', x: -250, y: -150, w: 500, h: 300, text: 'The diagram' }] })
        window.bento.select([])
        window.bento.canvas.setCamera({ x: -720, y: -420, z: 1 })
        return 'dg'
      })
      await frames(p)
      const boxOn = (id) => p.evaluate((id) => {
        const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)
        const r = n?.getBoundingClientRect()
        return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null
      }, id)
      const lap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
      const pic = await make(240, 160, 9)
      const there = await toClient(p, { x: 450, y: -250 })
      await p.mouse.move(there.x, there.y)
      await p.mouse.click(there.x, there.y)
      await frames(p)
      let n0 = (await pictures()).length
      await paste(p, [pic.i])
      await until(p, n0 + 1)
      const under = (await pictures()).at(-1)
      const ub = await boxOn(under.id)
      ok(ub && near(ub.x + ub.w / 2, there.x, 2) && near(ub.y + ub.h / 2, there.y, 2) && !lap(ub, await boxOn(diagram)),
        `a picture pasted after a click on empty paper lands under the pointer, off the drawing (${JSON.stringify({ ub, there })})`)

      // the pointer leaves the canvas (to the top bar): the middle of the view is taken by the diagram
      const bar = await p.evaluate(() => { const r = document.querySelector('.d-top, header, .d-bar')?.getBoundingClientRect() ?? { x: 0, y: 0, width: 10, height: 10 }; return { x: r.x + r.width / 2, y: r.y + Math.min(8, r.height / 2) } })
      await p.mouse.move(bar.x, bar.y)
      await p.mouse.move(bar.x + 1, bar.y)
      await p.evaluate(() => window.bento.store.change(() => { window.bento.store.page.shapes = window.bento.store.page.shapes.filter((s) => s.id === 'dg') }))
      await frames(p)
      n0 = (await pictures()).length
      await paste(p, [pic.i])
      await until(p, n0 + 1)
      const free = (await pictures()).at(-1)
      const fb = await boxOn(free.id), db = await boxOn(diagram)
      const view = await p.evaluate(() => window.bento.canvas.root.getBoundingClientRect().toJSON())
      ok(fb && db && !lap(fb, db) && fb.x >= view.x && fb.x + fb.w <= view.right && fb.y >= view.y && fb.y + fb.h <= view.bottom,
        `with the pointer away and the middle taken, a pasted picture lands on a free spot in view, not over the drawing (${JSON.stringify({ fb, db })})`)
      const again = await p.evaluate(async () => {
        const S = window.bento.store
        const before = S.page.shapes.at(-1)
        S.undo()
        const dt = new DataTransfer()
        dt.items.add(window.__made.at(-1))
        window.bento.canvas.root.focus()
        document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
        for (let i = 0; i < 100 && S.page.shapes.length < 2; i++) await new Promise((r) => setTimeout(r, 50))
        const after = S.page.shapes.at(-1)
        return { same: before.x === after.x && before.y === after.y, before: [before.x, before.y], after: [after.x, after.y] }
      })
      ok(again.same, `the same paste, undone and done again, lands on the same spot (${JSON.stringify(again)})`)

      // pasted text: its sticky notes find room the same way
      const lastPic = (await pictures()).at(-1).id
      await p.evaluate((lastPic) => { window.bento.store.change(() => { window.bento.store.page.shapes = window.bento.store.page.shapes.filter((s) => s.id === 'dg' || s.id === lastPic) }) }, lastPic)
      await paste(p, [], 'one\ntwo\nthree')
      await frames(p)
      const notes = await p.evaluate(() => window.bento.store.page.shapes.filter((s) => s.kind === 'sticky').map((s) => s.id))
      const nb = await Promise.all(notes.map((id) => boxOn(id)))
      const kb = await boxOn(lastPic)
      ok(notes.length === 3 && nb.every((b) => b && !lap(b, db) && !lap(b, kb)), `pasted lines become notes beside the drawing and the picture, on neither (${notes.length} notes)`)

      // the bar for a picture offers what shows on a picture: no fill, no text without a caption
      // (integration: wider than a phone that bar is draw-format-panel's Format panel)
      const barFor = async (ids) => {
        await p.evaluate((ids) => window.bento.select(ids), ids)
        await frames(p)
        return p.evaluate(() => {
          const props = document.querySelector('.d-format')
          const named = (re) => [...props.querySelectorAll('[aria-label]')].some((n) => re.test(n.getAttribute('aria-label')))
          return { shown: props.checkVisibility(), fill: named(/^Fill/), line: named(/^Line/), text: named(/^(Smaller text|Larger text|Bold|Text alignment)$/), turn: named(/^Turn/) }
        })
      }
      const lone = await barFor([lastPic])
      ok(lone.shown && !lone.fill && !lone.text && lone.line && lone.turn, `a picture's bar has its outline and turning, no fill and no text (${JSON.stringify(lone)})`)
      await p.evaluate((id) => { const S = window.bento.store; S.change(() => { S.page.shapes.find((s) => s.id === id).text = 'A caption' }) }, lastPic)
      const captioned = await barFor([lastPic])
      ok(captioned.text && !captioned.fill, `with a caption, its text can be styled; still no fill (${JSON.stringify(captioned)})`)
      const mixed = await barFor([lastPic, diagram])
      const fillWas = await p.evaluate((id) => window.bento.store.page.shapes.find((s) => s.id === id).fill, lastPic)
      await p.locator('.d-format [aria-label="Fill: Blue"], .d-format [aria-label^="Fill: "]:not([aria-label="Fill: None"])').first().click()
      await frames(p)
      const filled = await p.evaluate(([pid, did]) => { const g = (id) => window.bento.store.page.shapes.find((s) => s.id === id); return { pic: g(pid).fill, dg: g(did).fill } }, [lastPic, diagram])
      ok(mixed.fill && filled.pic === fillWas && typeof filled.dg === 'string', `a fill picked with a shape beside it colours the shape, never the picture (${JSON.stringify({ mixed, filled })})`)

      // no room in view (a band fills it top to bottom), the pointer away: the paste lands
      // in view (the middle), never on the free spot just off screen nobody sees
      await p.mouse.move(bar.x, bar.y)
      await p.mouse.move(bar.x + 1, bar.y)
      await p.evaluate(() => {
        const S = window.bento.store
        S.change(() => { S.page.shapes = [{ id: 'wall', kind: 'process', x: -3000, y: -480, w: 6000, h: 960, text: 'wall' }] })
        window.bento.select([])
        window.bento.canvas.setCamera({ x: -720, y: -420, z: 1 })
      })
      await frames(p)
      await paste(p, [], 'seen')
      await frames(p)
      const seen = await p.evaluate(() => window.bento.store.page.shapes.find((s) => s.kind === 'sticky' && s.text === 'seen')?.id)
      const sb = seen ? await boxOn(seen) : null
      const view2 = await p.evaluate(() => window.bento.canvas.root.getBoundingClientRect().toJSON())
      ok(sb && sb.x >= view2.x && sb.x + sb.w <= view2.right && sb.y >= view2.y && sb.y + sb.h <= view2.bottom,
        `with no free spot in view, a paste lands in view, not off screen (${JSON.stringify({ sb, view2 })})`)
    }

    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ─────────────────────────────────────── X. live: dormant, and two tabs
  if (section('X. live collaboration')) {
    // dormant: the starter, a saved drawing, a template and a reading copy
    // never dial out, and a never-shared drawing is written disarmed
    const { ctx, p, requests, errors } = await fresh()
    const hasSession = await p.evaluate(() => !!window.bento.sync)
    await p.waitForFunction(() => !!window.bento.doc.collab, null, { timeout: 5000 }).catch(() => {})
    const saved = await p.evaluate(() => window.bento.file())
    const block = JSON.parse(blockOf(saved) ?? 'null')
    ok(hasSession, 'the starter has a session (two tabs of one file keep in step)')
    ok(block?.collab?.on === false && !block.collab.sync, `a never-shared drawing is written disarmed (collab ${JSON.stringify(block?.collab && { on: block.collab.on, sync: !!block.collab.sync })})`)
    const fileX = join(dir, 'live.bento.html')
    writeFileSync(fileX, saved)
    // the same promise for a script: serialize() spliced into a file, on a page
    // that has saved nothing yet (a save is what disarms the drawing in memory)
    const s1 = await fresh()
    await s1.p.waitForFunction(() => !!window.bento.store.doc.collab?.key, null, { timeout: 5000 }).catch(() => {})
    const text = await s1.p.evaluate(() => window.bento.serialize())
    const s3 = await fresh()
    await s3.p.waitForFunction(() => !!window.bento.store.doc.collab?.key, null, { timeout: 5000 }).catch(() => {})
    const viaDoc = await s3.p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc)).collab?.on)
    await s3.ctx.close()
    await s1.ctx.close()
    const fileS = join(dir, 'serialized.bento.html')
    writeFileSync(fileS, saved.replace(blockOf(saved), () => `\n${text.replace(/</g, '\\u003c')}\n`))
    const s2 = await fresh(pathToFileURL(fileS).href)
    await s2.p.waitForTimeout(600)
    const sc = JSON.parse(text).collab
    ok(!!sc?.key && sc.on === false && viaDoc === false && s2.requests.length === 0, `serialize() and bento.doc of a never-shared drawing are disarmed too, and a file made from it asks the network for nothing (on ${sc?.on}, ${s2.requests.length} requests)`)
    await s2.ctx.close()
    const tmpl = join(dir, 'template.bento.html')
    writeFileSync(tmpl, saved.replace(blockOf(saved), () => `\n${JSON.stringify({ ...block, template: true }).replace(/</g, '\\u003c')}\n`))
    const reading = join(dir, 'reading.bento.html')
    const { collab: _c, ...plain } = block
    writeFileSync(reading, saved.replace(blockOf(saved), () => `\n${JSON.stringify({ ...plain, readonly: true }).replace(/</g, '\\u003c')}\n`))
    const t = await fresh(pathToFileURL(tmpl).href)
    const r = await fresh(pathToFileURL(reading).href)
    ok(await r.p.evaluate(() => window.bento.sync === null && window.bento.store.readOnly), 'a sealed reading copy has no session at all')

    // two tabs of the SAME file, one browser: what one draws, the other sees
    const a = await ctx.newPage(), b = await ctx.newPage()
    for (const q of [a, b]) {
      q.on('pageerror', (e) => errors.push(e.message))
      await q.goto(pathToFileURL(fileX).href)
      await q.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
      await q.evaluate(() => { window.__docs = 0; window.bento.store.on('doc', () => { window.__docs++ }) })
    }
    await frames(a); await frames(b)
    const vis = await b.evaluate(() => document.visibilityState)
    const seen = (q, fn, arg) => q.waitForFunction(fn, arg, { timeout: 5000 }).then(() => true, () => false)
    const r0 = await rectOf(b, 'orders')
    const o = await midOf(a, 'orders')
    await drag(a, o, { x: o.x + 80, y: o.y + 40 })
    const moved = await item(a, 'orders')
    const crossed = await seen(b, (x) => window.bento.store.page.shapes.find((s) => s.id === 'orders')?.x === x, moved.x)
    await frames(b)
    const r1 = await rectOf(b, 'orders')
    const zb = await b.evaluate(() => window.bento.canvas.cam.z)
    ok(crossed && moved.x > 368, `a drag in one tab reaches the other (x ${moved.x}; tab ${vis})`)
    ok(!!r0 && !!r1 && near(r1.x - r0.x, (moved.x - 368) * zb, 2) && near(r1.y - r0.y, (moved.y - 112) * zb, 2),
      `and is drawn there, measured on screen (${JSON.stringify(r0)} → ${JSON.stringify(r1)})`)
    const bState = await b.evaluate(() => ({ depth: window.bento.store.undoDepth, docs: window.__docs, dirty: window.bento.store.dirty }))
    ok(bState.depth === 0 && bState.docs === 0 && bState.dirty, `it is not the other tab's edit: no undo step, no 'doc' event, but unsaved (${JSON.stringify(bState)})`)

    // a gesture running in one tab when the other changes the same shape
    const st = await midOf(b, 'start')
    await b.mouse.move(st.x, st.y)
    await b.mouse.down()
    for (let i = 1; i <= 4; i++) await b.mouse.move(st.x + i * 15, st.y + i * 5)
    await a.evaluate(() => { const s = window.bento.store; s.change(() => { s.page.shapes.find((x) => x.id === 'start').fill = '#123456' }) })
    const recoloured = await seen(b, () => window.bento.store.page.shapes.find((x) => x.id === 'start')?.fill === '#123456')
    for (let i = 5; i <= 6; i++) await b.mouse.move(st.x + i * 15, st.y + i * 5)
    await b.mouse.up()
    await frames(b)
    const bStart = await item(b, 'start')
    const aCaught = await seen(a, (x) => window.bento.store.page.shapes.find((s) => s.id === 'start')?.x === x, bStart.x)
    const aStart = await item(a, 'start')
    ok(recoloured && bStart.fill === '#123456' && bStart.x > 96 && aCaught && aStart.fill === '#123456',
      `a drag running while the other tab recolours the shape: both land, in both tabs (${JSON.stringify([bStart.x, bStart.fill, aStart.x, aStart.fill])})`)
    await b.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await frames(b)
    const undone = await item(b, 'start')
    ok(undone.x === 96 && undone.fill === '#123456', `undo there takes back the drag and keeps the colour (${undone.x}, ${undone.fill})`)

    // what this person is in the middle of survives the page shown being
    // redrawn from scratch by somebody else (its name, its colour)
    const textOf = (q, id) => q.evaluate((id) => window.bento.store.page.shapes.find((x) => x.id === id)?.text ?? '', id)
    let at = await midOf(b, 'orders')
    await b.mouse.dblclick(at.x, at.y)
    await frames(b)
    await b.keyboard.press('End')
    await b.keyboard.type(' typed')
    await a.evaluate(() => { const s = window.bento.store; s.changeDoc(() => { s.page.name = 'Renamed' }) })
    const renamed = await seen(b, () => window.bento.store.page.name === 'Renamed')
    await frames(b)
    const stillOpen = await b.evaluate(() => !!document.querySelector('.d-edit'))
    await b.keyboard.press('Escape')
    await frames(b)
    ok(renamed && stillOpen && await textOf(b, 'orders') === 'Orders typed', `a label being typed survives the other tab renaming the page (open ${stillOpen}, "${await textOf(b, 'orders')}")`)
    // two people in one label: both keep their words
    at = await midOf(b, 'check')
    await b.mouse.dblclick(at.x, at.y)
    await frames(b)
    await b.keyboard.press('End')
    await b.keyboard.type(' twice')
    await a.evaluate(() => { const s = window.bento.store; s.change(() => { const it = s.page.shapes.find((x) => x.id === 'check'); it.text = `Now ${it.text}` }) })
    const theirs = await seen(b, () => window.bento.store.page.shapes.find((x) => x.id === 'check')?.text?.startsWith('Now '))
    await b.keyboard.press('Escape')
    await frames(b)
    const bothB = await textOf(b, 'check')
    const bothA = await seen(a, (x) => window.bento.store.page.shapes.find((s) => s.id === 'check')?.text === x, bothB)
    ok(theirs && bothB === 'Now Validate cart twice' && bothA, `two people typing in one label keep both, in both tabs ("${bothB}", other tab ${bothA ? 'the same' : `"${await textOf(a, 'check')}"`})`)
    // a drag carries on across the other tab recolouring the page
    at = await midOf(b, 'stock')
    const stock0 = await item(b, 'stock')
    const depth0 = await b.evaluate(() => window.bento.store.undoDepth)
    await b.mouse.move(at.x, at.y)
    await b.mouse.down()
    for (let i = 1; i <= 3; i++) await b.mouse.move(at.x + i * 20, at.y)
    await a.evaluate(() => { const s = window.bento.store; s.changeDoc(() => { s.page.bg = '#eeeeff' }) })
    const painted = await seen(b, () => window.bento.store.page.bg === '#eeeeff')
    for (let i = 4; i <= 6; i++) await b.mouse.move(at.x + i * 20, at.y)
    await b.mouse.up()
    await frames(b)
    const stock1 = await item(b, 'stock')
    const depth1 = await b.evaluate(() => window.bento.store.undoDepth)
    const stockA = await seen(a, (x) => window.bento.store.page.shapes.find((s) => s.id === 'stock')?.x === x, stock1.x)
    const zb2 = await b.evaluate(() => window.bento.canvas.cam.z)
    // 120 px on screen, snapped to the grid: far more than the 60 px it had
    // reached when the page changed
    ok(painted && stock1.x - stock0.x > 60 / zb2 + 16 && stock1.x - stock0.x <= 120 / zb2 + 16 && depth1 === depth0 + 1 && stockA,
      `a drag carries on across the other tab recolouring the page, and is one step there and here (${stock0.x} → ${stock1.x}, steps ${depth0} → ${depth1}, other tab ${stockA})`)
    // the copied JSON is the drawing, never the keys to its room
    await a.evaluate(() => { window.__clip = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__clip = t } } }) })
    await a.bringToFront()
    await a.getByRole('button', { name: 'More', exact: true }).click()
    await a.locator('.bkm-item', { hasText: 'Copy document JSON' }).click()
    await a.waitForFunction(() => window.__clip !== null, null, { timeout: 5000 }).catch(() => {})
    const clip = await a.evaluate(() => { try { return JSON.parse(window.__clip) } catch { return null } })
    const keyed = await a.evaluate(() => !!window.bento.doc.collab?.key)
    ok(!!clip?.pages?.length && keyed && !('collab' in clip), `Copy document JSON copies the drawing without the room and its keys (collab in memory ${keyed}, in the copy ${clip && 'collab' in clip})`)

    // something deleted under a selection and under a text edit
    await b.evaluate(() => window.bento.select(['done', 'pay']))
    await frames(b)
    const rcpt = await midOf(b, 'receipt')
    await b.mouse.dblclick(rcpt.x, rcpt.y)
    await frames(b)
    const editing = await b.evaluate(() => !!document.querySelector('.d-edit'))
    await b.keyboard.type('half typed')
    await a.evaluate(() => { const s = window.bento.store; s.change(() => { s.page.shapes = s.page.shapes.filter((x) => x.id !== 'receipt' && x.id !== 'done') }) })
    const goneB = await seen(b, () => !window.bento.store.page.shapes.some((x) => x.id === 'receipt'))
    await frames(b)
    const after = await b.evaluate(() => ({ sel: [...window.bento.store.selection], edit: !!document.querySelector('.d-edit'), node: !!document.querySelector('.d-world .d-item[data-id="receipt"]'), real: [...window.bento.store.selection].every((id) => window.bento.store.page.shapes.some((x) => x.id === id && x.kind === 'text')) }))
    ok(editing && goneB && after.edit && !after.node, `a shape deleted in one tab leaves the other's screen, and what is being typed in it goes on (section AU: as free text) (${JSON.stringify(after)})`)
    await b.keyboard.press('Escape')
    await frames(b)
    const back = await b.evaluate(() => window.bento.store.page.shapes.some((x) => x.id === 'receipt' || x.id === 'done'))
    ok(!back && after.sel.length === 1 && after.real, 'nothing selected is left that does not exist, and nothing deleted comes back')
    await b.evaluate(() => window.bento.store.undo()) // the words kept, away again
    await frames(b)

    // a page deleted under the reader
    await a.evaluate(() => { const s = window.bento.store; s.changeDoc(() => { s.doc.pages.push({ id: 'p-x', name: 'Second', shapes: [{ id: 'q', kind: 'rect', x: 0, y: 0, w: 80, h: 40 }] }) }) })
    await seen(b, () => window.bento.doc.pages.length === 2)
    await b.evaluate(() => window.bento.store.openPage('p-x'))
    await frames(b)
    await a.evaluate(() => { const s = window.bento.store; s.changeDoc(() => { s.doc.pages = s.doc.pages.filter((p) => p.id !== 'p-x') }) })
    const moved2 = await seen(b, () => window.bento.store.pageId !== 'p-x')
    await frames(b)
    const there = await b.evaluate(() => ({ page: window.bento.store.pageId, first: window.bento.doc.pages[0].id, nodes: document.querySelectorAll('.d-world .d-item').length }))
    ok(moved2 && there.page === there.first && there.nodes > 5, `a page deleted in one tab moves the other tab's reader to the page now in its place (${JSON.stringify(there)})`)
    const same = await Promise.all([a, b].map((q) => q.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); delete d.modified; delete d.collab; return JSON.stringify(d.pages) })))
    ok(same[0] === same[1], 'the two tabs hold the same drawing')
    ok([...requests, ...t.requests, ...r.requests].length === 0, `the relay was never dialled: no request from any tab, the template or the reading copy (${JSON.stringify([requests, t.requests, r.requests])})`)
    ok([...errors, ...t.errors, ...r.errors].length === 0, `no page error (${JSON.stringify([errors, t.errors, r.errors])})`)
    await t.ctx.close()
    await r.ctx.close()
    await ctx.close()
  }
  // ─────────── Xc. your own other tab is you, not a stranger
  if (section('Xc. your own other tab')) {
    // the original tab open, its saved copy opened beside it in the SAME
    // browser: they keep in step (BroadcastChannel, never the network), and
    // the other tab is "You (another tab)", not a person
    const { ctx, p, requests, errors } = await fresh()
    const saved = await p.evaluate(() => window.bento.file())
    const file = join(dir, 'own-tab.bento.html')
    writeFileSync(file, saved)
    const q = await ctx.newPage()
    q.on('pageerror', (e) => errors.push(e.message))
    await q.goto(pathToFileURL(file).href)
    await q.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
    const until = (pg, fn, arg, ms = 8000) => pg.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false)
    const met = await until(p, () => window.bento.sync.peers().length === 1) && await until(q, () => window.bento.sync.peers().length === 1)
    ok(met, 'the two tabs see each other (BroadcastChannel)')
    // a selection and a pointer in the second tab reach the first
    await q.evaluate(() => window.bento.store.select(['orders']))
    const o = await midOf(q, 'orders')
    await q.mouse.move(o.x - 30, o.y - 30); await q.mouse.move(o.x, o.y)
    const arrived = await until(p, () => { const s = window.bento.sync.peers()[0]?.sel ?? []; return s.includes('orders') && s.some((x) => x.startsWith('\u0000c:')) })
    await frames(p)
    const bar = await p.evaluate(() => ({
      n: document.querySelector('.d-share-n')?.textContent ?? null,
      faces: document.querySelectorAll('.d-faces .d-face').length,
      rings: document.querySelectorAll('.d-peer-ring').length,
      cursors: document.querySelectorAll('.d-peer').length,
      tip: document.querySelector('.d-share-btn')?.title,
    }))
    ok(arrived, 'the other tab\'s selection and pointer did arrive')
    ok(bar.n === '' && bar.faces === 0, `Share counts 0 other people and shows no face for your own tab (badge "${bar.n}", ${bar.faces} faces)`)
    ok(bar.rings === 0 && bar.cursors === 0, `your own tab draws no selection ring and no pointer (${bar.rings} rings, ${bar.cursors} pointers)`)
    ok(/another tab/.test(bar.tip ?? ''), `the button says the drawing is also open in another tab (${bar.tip})`)
    await p.click('.d-share-btn')
    const dlg = await p.evaluate(() => {
      const d = document.querySelector('[role="dialog"]')
      return { names: [...(d?.querySelectorAll('.d-person-name') ?? [])].map((n) => n.textContent), follow: d?.querySelectorAll('button.d-person').length ?? -1 }
    })
    ok(dlg.names.includes('You (another tab)') && dlg.follow === 0, `the people list says "You (another tab)", with nobody to follow (${JSON.stringify(dlg)})`)
    await p.keyboard.press('Escape')
    ok(requests.length === 0, `two tabs of a never-shared drawing keep in step without the network (${JSON.stringify(requests)})`)
    ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
    await ctx.close()
  }
  // ─────────── Xd. saving is not sharing, and the tabs of one browser agree
  if (section('Xd. saving is not sharing')) {
    // the real relay in this process (scripts/lib/relay-route.mjs), never the network
    const { relayWorld } = await import('./lib/relay-route.mjs')
    const { createServer } = await import('node:http')
    const pages = new Map([['/new.html', readFileSync(fileURLToPath(SHELL_URL), 'utf8')]])
    const server = createServer((req, res) => {
      const body = pages.get(new URL(req.url, 'http://x').pathname)
      if (body == null) { res.writeHead(404).end(); return }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body)
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    const ORIGIN = `http://127.0.0.1:${server.address().port}`
    const world = relayWorld()
    const outside = [], errors = []
    const machine = async () => {
      const c = await browser.newContext({ viewport: { width: 1280, height: 800 } })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await world.attach(c)
      return c
    }
    const open = async (c, path) => {
      const pg = await c.newPage()
      pg.on('pageerror', (e) => errors.push(e.message))
      await pg.goto(ORIGIN + path)
      await pg.waitForFunction(() => !!window.bento?.store?.doc.collab?.key, null, { timeout: 15000 })
      await frames(pg)
      return pg
    }
    const fileOf = (pg) => pg.evaluate(() => window.bento.file())
    const collabOf = (html) => { const c = JSON.parse(blockOf(html)).collab; return { on: c?.on, shared: c?.shared, state: !!c?.sync } }
    const isLive = (pg) => pg.waitForFunction(() => window.bento.live() === 'live', null, { timeout: 8000 }).then(() => true, () => false)
    const sockets = () => world.log.sockets.length
    try {
      const home = await machine()
      const made = await open(home, '/new.html')
      await made.evaluate(() => window.bento.add('rect', 10, 10, 'Mine'))
      const saved = await fileOf(made)
      await made.close()
      pages.set('/saved.html', saved)
      const one = await open(home, '/saved.html')
      const again = await fileOf(one)
      await one.waitForTimeout(500)
      ok(sockets() === 0 && await one.evaluate(() => window.bento.live()) === 'off' && [saved, again].every((h) => JSON.stringify(collabOf(h)) === '{"on":false,"shared":false,"state":false}'),
        `a new drawing, saved, reopened and saved again, asks for no socket and says nobody shared it (${sockets()} sockets, ${JSON.stringify([saved, again].map(collabOf))})`)

      // shared in one tab: the tab already open from the same file, and one
      // opened from it afterwards, are live too, and SAVE a file that is
      const two = await open(home, '/saved.html')
      await one.click('.d-share-btn')
      await one.getByRole('button', { name: 'Start sharing' }).click()
      const live1 = await isLive(one), live2 = await isLive(two)
      const three = await open(home, '/saved.html')
      const live3 = await isLive(three)
      const files = await Promise.all([one, two, three].map(fileOf))
      ok(live1 && live2 && live3, `shared in one tab, the other tabs of that file are live as well (${JSON.stringify([live1, live2, live3])})`)
      ok(files.every((h) => { const c = collabOf(h); return c.on === true && c.shared === undefined }), `and every one of them saves a file that is shared (${JSON.stringify(files.map(collabOf))})`)

      // a second copy, on another machine, joins and is drawn on
      pages.set('/copy.html', files[1])
      const away = await machine()
      const other = await open(away, '/copy.html')
      const joined = await isLive(other)
      await other.evaluate(() => window.bento.add('rect', 300, 10, 'From the other machine'))
      const came = await one.waitForFunction(() => window.bento.store.page.shapes.some((x) => x.text === 'From the other machine'), null, { timeout: 8000 }).then(() => true, () => false)
      ok(joined && came, `a copy saved after sharing joins from another machine, and what is drawn there arrives (${JSON.stringify([joined, came])})`)
      ok(outside.length === 0 && errors.length === 0, `nothing but the relay in this process was asked for, and no page error (${JSON.stringify([outside, errors])})`)
      await home.close(); await away.close()
    } finally { server.close() }
  }
  // ─────────── Xb. live through the real relay: sharing, presence, following
  if (section('Xb. sharing and presence through the relay')) {
    // server/sync-worker's Room served to browser contexts over routeWebSocket
    // (scripts/lib/relay-route.mjs). Two CONTEXTS are two people on two
    // machines: separate storage, separate keys, no BroadcastChannel between them.
    const { relayWorld } = await import('./lib/relay-route.mjs')
    const { createServer } = await import('node:http')
    const shell = readFileSync(fileURLToPath(SHELL_URL), 'utf8')
    const pages = new Map([['/fresh.html', shell]])
    const server = createServer((req, res) => {
      const body = pages.get(new URL(req.url, 'http://x').pathname)
      if (body == null) { res.writeHead(404).end(); return }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body)
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    const ORIGIN = `http://127.0.0.1:${server.address().port}`
    const world = relayWorld()
    const outside = [], errors = []
    const person = async (name) => {
      const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.addInitScript(([n]) => { delete window.showSaveFilePicker; try { localStorage.setItem('bento-author', n) } catch { /* none */ } }, [name])
      await world.attach(c)
      return c
    }
    const openIn = async (c, path) => {
      const pg = await c.newPage()
      pg.on('pageerror', (e) => errors.push(e.message))
      await pg.goto(ORIGIN + path)
      await pg.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
      await frames(pg)
      return pg
    }
    const downloadOf = async (pg, act) => {
      const [dl] = await Promise.all([pg.waitForEvent('download'), act()])
      return readFileSync(await dl.path(), 'utf8')
    }
    const until = (q, fn, arg, ms = 8000) => q.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false)
    const docOf = (html) => JSON.parse(blockOf(html))
    try {
      const anaCtx = await person('Ana Example')
      const ana = await openIn(anaCtx, '/fresh.html')
      await ana.waitForTimeout(600)
      ok(world.log.sockets.length === 0 && await ana.evaluate(() => window.bento.live()) === 'off', 'a new drawing opens no socket: it is not shared')
      await ana.click('.d-share-btn')
      const dlg = await ana.evaluate(() => ({ title: document.querySelector('[role="dialog"] h2')?.textContent, start: [...document.querySelectorAll('[role="dialog"] button')].some((b) => b.textContent === 'Start sharing'), hint: document.querySelector('[role="dialog"]')?.textContent.includes('The file is the key') }))
      ok(dlg.title === 'Share this drawing' && dlg.start && dlg.hint, `Share opens a dialog that says the file is the key, with Start sharing (${JSON.stringify(dlg)})`)
      ok(world.log.sockets.length === 0, 'opening it connects nothing')
      await ana.getByRole('button', { name: 'Start sharing' }).click()
      const live = await until(ana, () => window.bento.live() === 'live')
      ok(live && world.log.sockets.length === 1, `Start sharing connects to the relay (${await ana.evaluate(() => window.bento.live())}, ${world.log.sockets.length} socket, refused ${JSON.stringify(world.log.refused)})`)
      const state = await ana.evaluate(() => document.querySelector('.d-share')?.dataset.state)
      ok(state === 'live', `the Share button shows it (${state})`)
      const invite = await downloadOf(ana, () => ana.getByRole('button', { name: 'Save an invite copy…' }).click())
      const inv = docOf(invite)
      ok(inv.collab?.invite?.priv && !inv.collab.ownerPriv && inv.collab.on === true && inv.docId === await ana.evaluate(() => window.bento.doc.docId),
        'an invite copy carries an invite and the read key, never the owner\'s private key')
      await ana.keyboard.press('Escape')
      pages.set('/invite.html', invite)

      const benCtx = await person('Ben <img src=x onerror="window.__pwned=1">')
      const ben = await openIn(benCtx, '/invite.html')
      ok(await until(ben, () => window.bento.live() === 'live'), 'opening the invite copy joins the drawing')
      const met = await until(ana, () => document.querySelectorAll('.d-faces .d-face').length === 1) && await until(ben, () => document.querySelectorAll('.d-faces .d-face').length === 1)
      ok(met, 'each sees the other\'s face in the bar')
      // two browsers are two people, never "your other tab" (section Xc)
      const badges = await Promise.all([ana, ben].map((q) => q.evaluate(() => document.querySelector('.d-share-n')?.textContent)))
      ok(badges[0] === '1' && badges[1] === '1', `two browsers count each other as one other person (${JSON.stringify(badges)})`)

      // an edit crosses the relay, and is drawn
      const r0 = await rectOf(ben, 'pay')
      const pay = await midOf(ana, 'pay')
      await drag(ana, pay, { x: pay.x + 60, y: pay.y + 30 })
      const moved = await item(ana, 'pay')
      ok(await until(ben, (x) => window.bento.store.page.shapes.find((s) => s.id === 'pay')?.x === x, moved.x), `a drag reaches the other person (x ${moved.x})`)
      await frames(ben)
      const r1 = await rectOf(ben, 'pay')
      ok(!!r0 && !!r1 && r1.x > r0.x + 10, `and is drawn on their screen (${r0?.x} → ${r1?.x})`)

      // presence: Ana's pointer and selection, where they are on Ben's page
      await ana.evaluate(() => window.bento.select(['pay']))
      const target = { x: 700, y: 140 }
      const at = await toClient(ana, target)
      await ana.mouse.move(at.x - 20, at.y - 20)
      await ana.mouse.move(at.x, at.y)
      const seen = await until(ben, () => !!document.querySelector('.d-peer') && !!document.querySelector('.d-peer-ring'))
      await ben.waitForTimeout(400) // the pointer glides for 150 ms
      const pres = await ben.evaluate(([pt]) => {
        const c = window.bento.canvas, r = c.root.getBoundingClientRect()
        const cur = document.querySelector('.d-peer'), ring = document.querySelector('.d-peer-ring')
        const s = window.bento.store.page.shapes.find((x) => x.id === 'pay')
        const want = c.toScreen(pt), box = c.toScreen({ x: s.x, y: s.y })
        const cr = cur.getBoundingClientRect(), rr = ring.getBoundingClientRect()
        return { cur: [cr.left - r.left, cr.top - r.top], want: [want.x, want.y], ring: [rr.left - r.left, rr.top - r.top, rr.width, rr.height], box: [box.x, box.y, s.w * c.cam.z, s.h * c.cam.z], name: cur.querySelector('.d-peer-name').textContent, color: getComputedStyle(cur).getPropertyValue('--peer') }
      }, [target])
      ok(seen && near(pres.cur[0], pres.want[0], 2) && near(pres.cur[1], pres.want[1], 2) && pres.name === 'Ana Example',
        `Ana's pointer is drawn on Ben's screen where it is on the page, with her name (${JSON.stringify([pres.cur, pres.want, pres.name])})`)
      ok(near(pres.ring[0], pres.box[0], 2) && near(pres.ring[1], pres.box[1], 2) && near(pres.ring[2], pres.box[2], 2) && near(pres.ring[3], pres.box[3], 2),
        `and a ring around what she selected (${JSON.stringify([pres.ring, pres.box])})`)
      const benName = await ana.evaluate(async () => {
        const at = await new Promise((r) => { const f = () => { const n = document.querySelector('.d-faces .d-face'); n ? r(n) : setTimeout(f, 50) }; f() })
        return { title: at.title, imgs: document.querySelectorAll('.d-share img, .d-peers img').length, pwned: !!window.__pwned }
      })
      ok(benName.title.includes('<img src=x') && benName.imgs === 0 && !benName.pwned, `a name that looks like markup is shown as characters (${JSON.stringify(benName)})`)
      // the colour, worked out here from Ana's actor id the way presence.ts does
      const anaActor = await ana.evaluate(() => window.bento.sync.actor)
      let hh = 0x811c9dc5
      for (let i = 0; i < anaActor.length; i++) { hh ^= anaActor.charCodeAt(i); hh = Math.imul(hh, 0x01000193) }
      const anaFrameColor = await ben.evaluate(() => window.bento.sync.peers()[0]?.color)
      ok(pres.color.trim() === `hsl(${(hh >>> 0) % 360} 70% 42%)` && pres.color.trim() !== anaFrameColor,
        `a person's colour is made from their actor id, not taken from their frame (${pres.color} vs the frame's ${anaFrameColor})`)

      // following: Ben follows Ana to another page and another view
      // on another page, with her pointer at the same page point Ben is looking at
      const benCam = await ben.evaluate(() => ({ ...window.bento.canvas.cam }))
      await ana.evaluate((cam) => { const s = window.bento.store; s.changeDoc(() => { s.doc.pages.push({ id: 'p-two', name: 'Two', shapes: [{ id: 'far', kind: 'rect', x: 3000, y: 2000, w: 200, h: 100, text: 'far away' }] }) }); s.openPage('p-two'); window.bento.canvas.setCamera(cam) }, benCam)
      await until(ben, () => window.bento.doc.pages.length === 2)
      const at2 = await toClient(ana, target)
      await ana.mouse.move(at2.x + 5, at2.y + 5)
      await ana.mouse.move(at2.x, at2.y)
      const onTwo = await until(ben, () => window.bento.sync.peers().some((p) => p.slide === 'p-two'))
      await ben.waitForTimeout(300)
      const drawn = await ben.evaluate(() => ({ cur: !!document.querySelector('.d-peer'), ring: !!document.querySelector('.d-peer-ring'), page: window.bento.store.pageId }))
      ok(onTwo && !drawn.cur && !drawn.ring && drawn.page !== 'p-two', `someone on another page is not drawn on yours, even where you are looking (${JSON.stringify(drawn)})`)
      await ana.evaluate(() => window.bento.canvas.setCamera({ x: 2900, y: 1900, z: 1 }))
      await ana.mouse.move(at2.x + 3, at2.y + 3)
      await ben.click('.d-faces .d-face')
      const followed = await until(ben, () => window.bento.store.pageId === 'p-two')
      await frames(ben)
      const view = async (q) => q.evaluate(() => { const v = window.bento.canvas.viewBox(); return { cx: v.x + v.w / 2, cy: v.y + v.h / 2 } })
      const [va, vb] = [await view(ana), await view(ben)]
      ok(followed && near(va.cx, vb.cx, 4) && near(va.cy, vb.cy, 4), `clicking her face follows her: her page, the middle of her view (${JSON.stringify([va, vb])})`)
      const pill = await ben.evaluate(() => { const p = document.querySelector('.d-follow'); return p && !p.hidden ? p.textContent : '' })
      ok(pill.includes('Following Ana Example'), `and says so (${pill})`)
      await ana.evaluate(() => window.bento.canvas.setCamera({ x: 3400, y: 2400, z: 1 }))
      await ana.mouse.move(at.x, at.y)
      // her view's middle, measured: 3400 plus half her canvas, which is no
      // longer the whole window (integration: draw-format-panel's panel takes
      // the end edge), so 3400 + 640 would hold only for a 1280 px canvas
      const herMid = (await view(ana)).cx
      const tracked = await until(ben, (mid) => { const v = window.bento.canvas.viewBox(); return Math.abs(v.x + v.w / 2 - mid) < 120 }, herMid)
      ok(tracked, 'when she moves her view, the follower\'s view goes with her')
      const bb = await ben.evaluate(() => window.bento.canvas.root.getBoundingClientRect())
      await ben.mouse.move(bb.x + 40, bb.y + 200)
      await ben.mouse.down()
      await ben.mouse.up()
      await frames(ben)
      ok(await ben.evaluate(() => document.querySelector('.d-follow').hidden), 'taking the camera back stops following')

      // a view-only copy follows and changes nothing
      const vo = await downloadOf(ana, async () => { await ana.click('.d-share-btn'); await ana.getByRole('button', { name: 'Save a view-only copy…' }).click() })
      await ana.keyboard.press('Escape')
      const voDoc = docOf(vo)
      ok(voDoc.collab?.role === 'reader' && !voDoc.collab.ownerPriv && !voDoc.collab.invite && voDoc.readonly === true, 'a view-only copy carries the read key and no way to sign')
      pages.set('/view.html', vo)
      const caraCtx = await person('Cara')
      const cara = await openIn(caraCtx, '/view.html')
      ok(await until(cara, () => window.bento.live() === 'viewer' && window.bento.store.readOnly), 'it opens locked, following')
      await ana.evaluate(() => { const s = window.bento.store; s.openPage('p-1'); s.change(() => { s.page.shapes.find((x) => x.id === 'check').text = 'Checked live' }) })
      ok(await until(cara, () => window.bento.doc.pages[0].shapes.find((x) => x.id === 'check')?.text === 'Checked live'), 'and receives every change')

      // what the relay carried
      const wire = world.log.frames.map((f) => f.text).join('\n')
      ok(world.log.frames.length > 10 && !/Order placed|Validate cart|Checked live|far away|Ana Example|"shapes"|"pages"/.test(wire),
        `nothing the relay carried holds a label, a page or a person's name in the clear (${world.log.frames.length} frames)`)

      // stopping
      await ana.click('.d-share-btn')
      await ana.getByRole('button', { name: 'Stop sharing' }).click()
      await ana.keyboard.press('Escape')
      const off = await ana.evaluate(() => ({ st: window.bento.live(), on: window.bento.doc.collab?.on }))
      const saved = docOf(await ana.evaluate(() => window.bento.file()))
      ok(off.st === 'off' && off.on === false && saved.collab?.on === false, `Stop sharing goes offline, and the file is written that way (${JSON.stringify(off)})`)
      ok(outside.length === 0, `nothing reached for anything but the page and the relay (${JSON.stringify(outside)})`)
      ok(errors.length === 0, `no page error (${JSON.stringify(errors)})`)
      for (const c of [anaCtx, benCtx, caraCtx]) await c.close()
    } finally {
      server.close()
    }
  }

  // ─────────────────────────────────────────────────────── AD. templates
  if (section('AD. templates')) {
    const { ctx, p, requests, errors } = await fresh()
    const T = (en) => p.evaluate((en) => window.bento.i18n.t(en), en)
    await p.evaluate(() => window.bento.i18n.setLocale('de'))
    const [addPage, gallery, retroName, kanbanName, flowName] = await Promise.all(['Add a page', 'Templates…', 'Retrospective', 'Kanban board', 'Flowchart'].map(T))
    ok(gallery !== 'Templates…' && retroName === 'Retrospektive', `the words are German (${gallery}, ${retroName})`)
    const card = () => p.evaluate(() => {
      const c = document.querySelector('.d-start')
      const r = c?.getBoundingClientRect()
      return { shown: !!c && !c.hidden && r.width > 0 && r.height > 0, text: c?.textContent ?? '' }
    })
    const c0 = await card()
    ok(!c0.shown, 'a page with a drawing on it shows no empty-page card')
    await p.click(`button[aria-label="${addPage}"]`)
    await frames(p)
    const c1 = await card()
    ok(c1.shown && c1.text.includes('Diese Seite ist leer'), `a new, empty page offers the templates, in German (${JSON.stringify(c1.text)})`)
    const page = await p.evaluate(() => ({ id: window.bento.store.pageId, n: window.bento.doc.pages.length, depth: window.bento.store.undoDepth }))
    await p.click('.d-start button', { timeout: 5000 })
    await frames(p)
    const focus = () => p.evaluate(() => {
      const a = document.activeElement
      return { id: a?.dataset?.id ?? null, name: a?.querySelector?.('.d-tpl-name')?.textContent ?? null, canvas: a === window.bento.canvas.root, dialog: !!document.querySelector('[role="dialog"]') }
    })
    const f0 = await focus()
    const tiles = await p.evaluate(() => [...document.querySelectorAll('.d-tpl')].map((b) => ({ id: b.dataset.id, svg: b.querySelectorAll('svg text').length })))
    ok(f0.dialog && f0.id === 'flowchart' && tiles.length === 9 && tiles.every((x) => x.svg > 0), `the gallery opens on its first template, nine live thumbnails with their words (${JSON.stringify(f0)}; ${tiles.length})`)
    for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowRight')
    const f1 = await focus()
    ok(f1.id === 'retro' && f1.name === retroName, `three presses of → reach ${retroName} (${JSON.stringify(f1)})`)
    await p.keyboard.press(kanbanName[0].toLowerCase())
    const f2 = await focus()
    await p.keyboard.press('ArrowLeft')
    const f3 = await focus()
    ok(f2.id === 'kanban' && f3.id === 'retro', `a letter jumps to the next name it starts (${f2.id}), ← goes back (${f3.id})`)
    await p.keyboard.press('Enter')
    await frames(p)
    await frames(p)
    const got = await p.evaluate(() => {
      const s = window.bento.store
      const root = window.bento.canvas.root.getBoundingClientRect()
      const ids = s.page.shapes.map((x) => x.id)
      const rects = ids.map((id) => [...document.querySelectorAll('.d-world .d-item')].find((n) => n.dataset.id === id)?.getBoundingClientRect()).filter(Boolean)
      const u = rects.length ? rects.reduce((a, r) => ({ l: Math.min(a.l, r.left), t: Math.min(a.t, r.top), r: Math.max(a.r, r.right), b: Math.max(a.b, r.bottom) }), { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity }) : null
      return {
        page: s.pageId, pages: window.bento.doc.pages.length, depth: s.undoDepth, n: ids.length, mounted: rects.length,
        texts: s.page.shapes.map((x) => x.text).filter(Boolean), root: { l: root.left, t: root.top, r: root.right, b: root.bottom }, u,
        canvas: document.activeElement === window.bento.canvas.root, dialog: !!document.querySelector('[role="dialog"]'),
      }
    })
    ok(!got.dialog && got.page === page.id && got.pages === page.n && got.n >= 9 && got.depth === page.depth + 1,
      `Enter puts the retrospective on that page, ${got.n} items in one undo step (${got.depth - page.depth} step)`)
    ok(got.texts.includes('Lief gut') && got.texts.includes('Maßnahmen') && got.texts.includes('Team-Retrospektive') && !got.texts.includes('Went well'), `its words are German (${got.texts.slice(0, 4).join(', ')})`)
    const u = got.u
    const inView = u && u.l >= got.root.l && u.t >= got.root.t && u.r <= got.root.r && u.b <= got.root.b
    const share = u ? Math.max((u.r - u.l) / (got.root.r - got.root.l), (u.b - u.t) / (got.root.b - got.root.t)) : 0
    ok(got.mounted === got.n && inView && share > 0.6, `the camera fits it: all ${got.mounted} items are on screen and fill ${Math.round(share * 100)}% of it (${JSON.stringify(u)})`)
    ok(got.canvas, 'the keys are back on the canvas')
    ok(!(await card()).shown, 'and the empty-page card is gone')
    await p.keyboard.press('Control+z')
    await frames(p)
    const un = await p.evaluate(() => ({ n: window.bento.store.page.shapes.length, page: window.bento.store.pageId }))
    ok(un.n === 0 && un.page === page.id && (await card()).shown, `one undo takes all of it away, and the card is back (${un.n} items)`)
    await p.keyboard.press('Control+Shift+z')
    await frames(p)
    ok((await p.evaluate(() => window.bento.store.page.shapes.length)) === got.n, 'one redo brings it back')

    // from the menu, on the page with the welcome drawing on it
    await p.click('.d-pages .d-tab >> nth=0')
    await frames(p)
    const first = await p.evaluate(() => ({ id: window.bento.store.pageId, json: JSON.stringify(window.bento.store.page.shapes), pages: window.bento.doc.pages.length }))
    const more = await T('More')
    await p.click(`button.bkm-trigger[aria-label="${more}"]`)
    await p.getByRole('menuitem', { name: gallery }).click()
    await frames(p)
    const hint = await p.evaluate(() => document.querySelector('.d-tpl-body .d-hint')?.textContent)
    ok(/neue Seite/.test(hint ?? ''), `the gallery says where it goes: ${JSON.stringify(hint)}`)
    await p.keyboard.press('Escape')
    await frames(p)
    const esc = await p.evaluate(() => ({ pages: window.bento.doc.pages.length, dialog: !!document.querySelector('[role="dialog"]'), canvas: document.activeElement === window.bento.canvas.root }))
    ok(esc.pages === first.pages && !esc.dialog && esc.canvas, `Escape closes it, inserts nothing, and gives the canvas the keys (${JSON.stringify(esc)})`)
    // asked twice (a script, a key and a click in one frame), it opens once:
    // two stacked galleries were closed together by one Escape
    await p.evaluate(() => { window.bento.templates.open(); window.bento.templates.open() })
    await frames(p)
    const twice = await p.evaluate(() => document.querySelectorAll('.d-tpl-card').length)
    await p.keyboard.press('Escape')
    await frames(p)
    const after = await p.evaluate(() => document.querySelectorAll('.d-tpl-card').length)
    await p.evaluate(() => window.bento.templates.open())
    await frames(p)
    const again = await p.evaluate(() => document.querySelectorAll('.d-tpl-card').length)
    await p.keyboard.press('Escape')
    await frames(p)
    ok(twice === 1 && after === 0 && again === 1, `opened twice at once, there is one gallery, and it opens again once closed (${twice}, ${after}, ${again})`)
    await p.click(`button.bkm-trigger[aria-label="${more}"]`)
    await p.getByRole('menuitem', { name: gallery }).click()
    await frames(p)
    await p.click('.d-tpl[data-id="flowchart"]')
    await frames(p)
    await frames(p)
    const fl = await p.evaluate((firstId) => {
      const d = window.bento.doc
      const pg = d.pages.find((x) => x.id === window.bento.store.pageId)
      return { pages: d.pages.length, name: pg.name, open: pg.id !== firstId, n: pg.shapes.length, first: JSON.stringify(d.pages.find((x) => x.id === firstId).shapes), depth: window.bento.store.undoDepth }
    }, first.id)
    ok(fl.pages === first.pages + 1 && fl.open && fl.name === flowName && fl.n > 0, `a click puts the flowchart on a new page named "${fl.name}", and opens it`)
    ok(fl.first === first.json, 'the welcome drawing is left as it was')
    await p.keyboard.press('Control+z')
    await frames(p)
    ok((await p.evaluate(() => window.bento.doc.pages.length)) === first.pages, 'one undo takes that page away')
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()

    const size = readFileSync(fileURLToPath(SHELL_URL)).length
    const base = process.env.DRAW_BASE_SHELL ? readFileSync(process.env.DRAW_BASE_SHELL).length : null
    console.log(`  info  the shell is ${size} bytes${base === null ? '' : `, ${size - base >= 0 ? '+' : ''}${size - base} against ${process.env.DRAW_BASE_SHELL}`}`)
  }

  // ──────────────────────────────────────────────── AB. Excalidraw import
  if (section('AB. Excalidraw import')) {
    const { ctx, p, requests, errors } = await fresh()
    const doc = () => p.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); delete d.modified; return d })
    const choose = async (name, text) => {
      await p.getByRole('button', { name: 'More', exact: true }).click()
      const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.locator('.bkm-item', { hasText: 'Import from Excalidraw…' }).click()])
      await chooser.setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) })
    }
    const X = (type, id, over = {}) => ({
      id, type, x: 0, y: 0, width: 160, height: 80, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid',
      strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, isDeleted: false,
      boundElements: null, link: null, locked: false, ...over,
    })
    const HOSTILE = '<img src=https://example.test/t.png onerror=window.__pwned=1>'
    const A = 'https://example.test/'
    const scene = (dx = 0) => [
      X('rectangle', 'r', { x: dx, y: 0, backgroundColor: `url(${A}bg)`, strokeColor: `url(${A}s)`, link: `javascript:window.__pwned=2`, boundElements: [{ id: 'rt', type: 'text' }, { id: 'a', type: 'arrow' }] }),
      X('text', 'rt', { x: dx + 20, y: 25, width: 120, height: 25, text: `Start${HOSTILE}`, originalText: `Start${HOSTILE}`, fontSize: 20, fontFamily: 5, textAlign: 'center', verticalAlign: 'middle', containerId: 'r' }),
      X('ellipse', 'o', { x: dx + 400, y: 0, width: 140, height: 80, backgroundColor: '#ffc9c9', boundElements: [{ id: 'a', type: 'arrow' }] }),
      X('arrow', 'a', { x: dx + 162, y: 40, width: 236, height: 0, points: [[0, 0], [236, 0]], startBinding: { elementId: 'r', focus: 0, gap: 2 }, endBinding: { elementId: 'o', focus: 0, gap: 2 }, startArrowhead: null, endArrowhead: 'arrow', elbowed: false }),
    ]
    const FILE = JSON.stringify({
      type: 'excalidraw', version: 2, source: 'https://excalidraw.com',
      elements: [...scene(), X('image', 'i', { x: 700, fileId: 'f', status: 'saved' })],
      appState: { viewBackgroundColor: '#ffffff' }, files: { f: { mimeType: 'image/png', id: 'f', dataURL: `data:image/png;base64,AAAA` } },
    })
    const before = await doc()
    const imgs0 = await p.evaluate(() => document.querySelectorAll('img').length)
    // the menu offers it; without it, nothing below can run
    await p.getByRole('button', { name: 'More', exact: true }).click()
    const offered = await p.locator('.bkm-item', { hasText: 'Import from Excalidraw…' }).count()
    await p.keyboard.press('Escape')
    ok(offered === 1, `the More menu offers "Import from Excalidraw…" (${offered})`)
    if (offered === 1) {
      await choose('Flow.excalidraw', FILE)
      await p.waitForSelector('.bkd-card .d-lost')
      await frames(p)
      const after = await doc()
      const got = await p.evaluate(() => {
        const page = window.bento.store.page
        return {
          name: page.name, shapes: page.shapes, mounted: document.querySelectorAll('.d-world .d-item').length,
          imgs: document.querySelectorAll('img').length, pwned: window.__pwned ?? null,
          lost: [...document.querySelectorAll('.d-lost li')].map((n) => n.textContent),
          // every attribute on the canvas but a name read aloud, which is the
          // label's own words, as text
          attrs: [...document.querySelectorAll('.d-world *')].flatMap((n) => [...n.attributes].filter((a) => a.name !== 'aria-label').map((a) => `${a.name}=${a.value}`)).join(' '),
        }
      })
      const rect = got.shapes.find((s) => s.kind === 'rect'), oval = got.shapes.find((s) => s.kind === 'ellipse'), edge = got.shapes.find((s) => s.kind === 'edge')
      ok(after.pages.length === before.pages.length + 1 && isDeepStrictEqual(after.pages[0], before.pages[0]) && after.docId === before.docId,
        `the file adds a page and leaves the open page and the docId alone (${after.pages.length} pages)`)
      ok(got.name === 'Flow' && got.mounted === 3 && rect?.text === `Start${HOSTILE}` && edge?.from.el === rect.id && edge?.to.el === oval?.id,
        `the new page is open with its three items drawn, the bound text is the box's label (as text), and the arrow is glued at both ends (${got.mounted} nodes)`)
      ok(got.imgs === imgs0 && got.pwned === null && !/example\.test|javascript:/.test(got.attrs + JSON.stringify(got.shapes.map((s) => ({ ...s, text: '' })))) && requests.length === 0,
        `nothing in it became an element, ran, or was asked for (img ${imgs0} → ${got.imgs}, requests ${JSON.stringify(requests)}; ${(got.attrs.match(/.{0,60}(?:example\.test|javascript:).{0,20}/g) ?? []).join(' | ')})`)
      ok(got.lost.some((x) => /picture/.test(x)) && got.lost.some((x) => /link/.test(x)) && got.lost.some((x) => /colour/.test(x)) && got.lost.some((x) => /Excalifont/.test(x)),
        `what was lost is listed as text (${JSON.stringify(got.lost)})`)
      // geometry, measured: the shapes are where the model says, and the drawn
      // line runs between them
      const geo = await p.evaluate(([r, o, e]) => {
        const c = window.bento.canvas
        // the line's own path: its node also holds the tip and the room around it
        const box = (id, path) => { let n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id); if (path) n = n?.querySelector('path'); const b = n?.getBoundingClientRect(); return b && { x: b.x, y: b.y, w: b.width, h: b.height } }
        const root = c.root.getBoundingClientRect()
        const at = (pt) => { const s = c.toScreen(pt); return { x: root.left + s.x, y: root.top + s.y } }
        return { r: box(r.id), o: box(o.id), e: box(e.id, true), rTL: at({ x: r.x, y: r.y }), rBR: at({ x: r.x + r.w, y: r.y + r.h }), oTL: at({ x: o.x, y: o.y }) }
      }, [rect, oval, edge])
      ok(near(geo.r.x, geo.rTL.x, 3) && near(geo.r.y, geo.rTL.y, 3) && near(geo.r.x + geo.r.w, geo.rBR.x, 3) && near(geo.o.x, geo.oTL.x, 3)
        && geo.e.x >= geo.r.x + geo.r.w - 4 && geo.e.x + geo.e.w <= geo.o.x + 4 && geo.e.w > (geo.o.x - (geo.r.x + geo.r.w)) * 0.8,
        `measured on screen, the box and the ellipse are where the model puts them, and the line spans the gap between them (${JSON.stringify(geo)})`)
      await p.locator('.bkd-card button', { hasText: 'Done' }).click()
      await frames(p)
      ok(await p.evaluate(() => document.activeElement === window.bento.canvas.root), 'closing the list gives the keyboard back to the canvas')
      await p.keyboard.press('ControlOrMeta+z')
      await frames(p)
      ok(isDeepStrictEqual((await doc()).pages, before.pages), 'one undo takes the whole import back')

      // a library: its items on the open page, side by side, selected; one undo
      const LIB = JSON.stringify({ type: 'excalidrawlib', version: 2, source: 'https://excalidraw.com', libraryItems: [
        { id: 'l1', status: 'published', created: 1, elements: [X('diamond', 'd', { x: 5000, y: 5000, roughness: 0, fontFamily: 2 })] },
        { id: 'l2', status: 'published', created: 1, elements: scene(-3000).map((e) => ({ ...e, roughness: 0, link: null, strokeColor: '#1e1e1e', backgroundColor: 'transparent' })).map((e) => e.type === 'text' ? { ...e, fontFamily: 2 } : e) },
      ] })
      const pageId = await p.evaluate(() => window.bento.store.pageId)
      const n0 = (await items(p)).length
      await choose('shapes.excalidrawlib', LIB)
      const toasted = await p.waitForFunction(() => /library item/.test(document.querySelector('.d-toast')?.textContent ?? ''), null, { timeout: 5000 }).then(() => true, () => false)
      await frames(p)
      const lib = await p.evaluate(() => ({ page: window.bento.store.pageId, pages: window.bento.doc.pages.length, sel: [...window.bento.store.selection], shapes: window.bento.store.page.shapes, dialog: !!document.querySelector('.bkd-card') }))
      const added = lib.shapes.slice(n0)
      const dia = added.find((s) => s.kind === 'diamond'), r2 = added.find((s) => s.kind === 'rect')
      ok(toasted && !lib.dialog && lib.page === pageId && lib.pages === before.pages.length && added.length === 4 && lib.sel.length === 4 && added.every((s) => lib.sel.includes(s.id)),
        `a library goes on the open page, selected, with a word and no dialog when nothing was lost (${added.length} added, ${lib.sel.length} selected)`)
      ok(dia && r2 && dia.x + dia.w <= r2.x && Math.abs(dia.y + dia.h / 2 - (r2.y + 40)) < 30, `its items sit side by side in a row (${JSON.stringify([dia?.x, dia?.w, r2?.x])})`)
      await p.evaluate(() => window.bento.canvas.root.focus())
      await p.keyboard.press('ControlOrMeta+z')
      await frames(p)
      ok((await items(p)).length === n0, 'one undo takes the library back')

      // copy in excalidraw.com, paste here: Excalidraw's clipboard JSON
      const CLIP = JSON.stringify({ type: 'excalidraw/clipboard', elements: scene(), files: {} })
      const pasteText = (text) => p.evaluate((text) => {
        window.bento.canvas.root.focus()
        const dt = new DataTransfer()
        dt.setData('text/plain', text)
        document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
      }, text)
      await p.evaluate(() => window.bento.store.select([]))
      await frames(p)
      const notes0 = await p.evaluate(() => window.bento.store.page.shapes.filter((s) => s.kind === 'sticky').length)
      await pasteText(CLIP)
      await frames(p)
      const pasted = await p.evaluate(() => {
        const c = window.bento.canvas
        const sel = [...window.bento.store.selection]
        const shapes = window.bento.store.page.shapes.filter((s) => sel.includes(s.id))
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
        for (const n of document.querySelectorAll('.d-world .d-item')) {
          if (!sel.includes(n.dataset.id)) continue
          const b = n.getBoundingClientRect()
          x0 = Math.min(x0, b.left); y0 = Math.min(y0, b.top); x1 = Math.max(x1, b.right); y1 = Math.max(y1, b.bottom)
        }
        const r = c.root.getBoundingClientRect()
        return { shapes, notes: window.bento.store.page.shapes.filter((s) => s.kind === 'sticky').length, mid: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, view: { x: r.left + r.width / 2, y: r.top + r.height / 2 }, dialog: !!document.querySelector('.bkd-card')}
      })
      const pr = pasted.shapes.find((s) => s.kind === 'rect'), po = pasted.shapes.find((s) => s.kind === 'ellipse'), pe = pasted.shapes.find((s) => s.kind === 'edge')
      ok(pasted.shapes.length === 3 && pe?.from.el === pr?.id && pe?.to.el === po?.id && pr?.text === `Start${HOSTILE}` && pasted.notes === notes0,
        `pasted Excalidraw shapes are shapes (not sticky notes), selected, with the arrow glued to both (${JSON.stringify(pasted.shapes.map((s) => s.kind))})`)
      ok(near(pasted.mid.x, pasted.view.x, 30) && near(pasted.mid.y, pasted.view.y, 30), `measured on screen, they land in the middle of the view (${JSON.stringify([pasted.mid, pasted.view])})`)
      ok(pasted.dialog && /Pasted 3 items/.test(await p.locator('.bkd-card').innerText()), 'a paste that lost a link and a colour says so, in a list')
      await p.locator('.bkd-card button', { hasText: 'Done' }).click()
      await frames(p)
      await p.keyboard.press('ControlOrMeta+z')
      await frames(p)
      ok((await items(p)).length === n0, 'one undo takes the paste back')
      // only the look lost: a word, no dialog
      await pasteText(JSON.stringify({ type: 'excalidraw/clipboard', elements: [X('ellipse', 'e1', { roughness: 2 })] }))
      const quiet = await p.waitForFunction(() => /Pasted 1 items from Excalidraw\. Drawn in this app’s own font, with clean lines/.test(document.querySelector('.d-toast')?.textContent ?? ''), null, { timeout: 5000 }).then(() => true, () => false)
      ok(quiet && !(await p.evaluate(() => !!document.querySelector('.bkd-card'))), `a paste that lost only its hand-drawn look is told in a word, without a dialog (${await p.evaluate(() => document.querySelector('.d-toast')?.textContent)})`)
      // Excalidraw since its 2025 binding rework stores a fixedPoint on EVERY
      // binding; an 'orbit' one (the default) is only where the line aims,
      // here the middle of each box. Measured: the line runs between the
      // boxes, not from the middle of one to the middle of the other.
      const ORBIT = { mode: 'orbit', fixedPoint: [0.5, 0.5] }
      await pasteText(JSON.stringify({ type: 'excalidraw/clipboard', elements: [
        X('rectangle', 'm1', { roughness: 0 }), X('rectangle', 'm2', { x: 400, roughness: 0 }),
        X('arrow', 'ma', { x: 162, y: 40, width: 236, height: 0, roughness: 0, points: [[0, 0], [236, 0]], startBinding: { elementId: 'm1', ...ORBIT }, endBinding: { elementId: 'm2', ...ORBIT }, startArrowhead: null, endArrowhead: 'arrow', elbowed: false }),
      ] }))
      await frames(p)
      const orbit = await p.evaluate(() => {
        const sel = [...window.bento.store.selection]
        const shapes = window.bento.store.page.shapes.filter((s) => sel.includes(s.id))
        const box = (s, path) => { let n = document.querySelector(`.d-world .d-item[data-id="${s.id}"]`); if (path) n = n?.querySelector('path'); const b = n?.getBoundingClientRect(); return b && { l: b.left, r: b.right } }
        const [a, b] = shapes.filter((s) => s.kind === 'rect').sort((x, y) => x.x - y.x)
        const e = shapes.find((s) => s.kind === 'edge')
        return { a: a && box(a), b: b && box(b), e: e && box(e, true), glued: !!e && e.from.el === a?.id && e.to.el === b?.id }
      })
      ok(orbit.glued && orbit.e && orbit.e.l >= orbit.a.r - 4 && orbit.e.r <= orbit.b.l + 4,
        `an arrow bound in orbit around the middle of each box is glued and, measured on screen, runs between them, not from inside them (${JSON.stringify(orbit)})`)
      await p.evaluate(() => window.bento.canvas.root.focus())
      await p.keyboard.press('ControlOrMeta+z')
      await frames(p)
      // refusals change nothing
      const now = await doc()
      await choose('broken.excalidraw', FILE.slice(0, 200))
      const damaged = await p.waitForFunction(() => /damaged/.test(document.querySelector('.d-toast')?.textContent ?? ''), null, { timeout: 5000 }).then(() => true, () => false)
      await pasteText('{"type":"excalidraw/clipboard","elements":[')
      ok(damaged && isDeepStrictEqual(await doc(), now), 'a damaged file and a damaged paste are refused, in words, and change nothing')
    }
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ─────────────────────────────────────────────────────── AA. presenting
  if (section('AA. presenting')) {
    const talk = {
      format: 'bento/draw', version: 1, docId: '7d1f0c2e-3b4a-4c5d-8e6f-a1b2c3d4e5f6', title: 'Talk', router: 2,
      pages: [
        { id: 'p1', name: 'Board', shapes: [
          // stored out of reading order on purpose
          { id: 'f3', kind: 'frame', x: 100, y: 800, w: 700, h: 450, text: 'Three' },
          { id: 'f2', kind: 'frame', x: 1000, y: 40, w: 600, h: 400, text: 'Two' },
          { id: 'f1', kind: 'frame', x: 0, y: 0, w: 800, h: 500, text: 'One' },
          { id: 's1', kind: 'process', x: 200, y: 200, w: 160, h: 80, text: 'Inside one' },
          { id: 's2', kind: 'process', x: 1200, y: 200, w: 160, h: 80, text: 'Inside two' },
          { id: 'e1', kind: 'edge', from: { el: 's1', x: 360, y: 240 }, to: { el: 's2', x: 1200, y: 240 } },
        ] },
        { id: 'p2', name: 'Notes', shapes: [
          { id: 'n1', kind: 'sticky', x: 0, y: 0, w: 176, h: 176, text: 'No frames here' },
          { id: 'n2', kind: 'sticky', x: 900, y: 500, w: 176, h: 176, text: 'The whole page is one step' },
        ] },
      ],
    }
    // a build without presenting answers null here, so its rows go red rather than the rig stopping
    const state = (p) => p.evaluate(() => window.bento.presenting?.() ?? null)
    const settled = (p) => p.waitForFunction(() => { const s = window.bento.presenting?.(); return !s || !s.moving }, null, { timeout: 5000 })
    /** where an item is on screen against the viewport: its margins on each side */
    const margins = async (p, id) => {
      const r = await rectOf(p, id)
      const it = await item(p, id)
      const vw = await p.evaluate(() => [innerWidth, innerHeight])
      // the zoom, from the item's size on screen; a frame's title needs 26 page px above it
      return r && { l: r.x, r: vw[0] - (r.x + r.w), t: r.y, b: vw[1] - (r.y + r.h), w: r.w, h: r.h, vw, room: it?.text ? 26 * (r.w / it.w) : 0 }
    }
    const centredFit = (m, label) => {
      const pad = Math.max(16, Math.min(64, Math.min(m.vw[0], m.vw[1]) * 0.05))
      ok(!!m && near(m.l, m.r, 2) && near(m.t, m.b, 2), `${label}: centred on the screen (margins l ${m?.l.toFixed(1)} r ${m?.r.toFixed(1)} t ${m?.t.toFixed(1)} b ${m?.b.toFixed(1)})`)
      // fitted: whole, clear of the padding, and as large as fits on one axis
      // (above, the title's room of 26 page px at this zoom)
      const side = m ? Math.min(m.l, m.r) : -1, end = m ? Math.min(m.t, m.b) - m.room : -1
      ok(!!m && side >= pad - 1.5 && end >= pad - 1.5 && (near(side, pad, 2) || near(end, pad, 2)),
        `${label}: fitted, as large as fits inside ${Math.round(pad)} px of padding and its title's room (sides ${side.toFixed(1)}, ends ${end.toFixed(1)})`)
    }

    const { ctx, p, requests, errors } = await fresh()
    await p.evaluate((j) => window.bento.loadDoc(j), JSON.stringify(talk))
    await frames(p)
    // something to undo, a selection, and a camera of the reader's own
    await p.evaluate(() => { window.bento.add('rect', 400, 1000, 'undo me') })
    await p.evaluate(() => { window.bento.select(['s1']); window.bento.canvas.setCamera({ x: -123.5, y: 45.25, z: 0.83 }) })
    await frames(p)
    // Integration (draw-sync): every write (bento.file() below) first writes
    // the drawing's `collab` capability disarmed (live.ts beforeWrite). It is
    // the copy's own capability, never content (docclass.ts), so the drawing
    // is compared without it
    const content = (j) => { const d = JSON.parse(j); delete d.collab; return JSON.stringify(d) }
    const before = await p.evaluate(() => ({ json: window.bento.serialize(), depth: window.bento.store.undoDepth, cam: { ...window.bento.canvas.cam }, page: window.bento.store.pageId, sel: [...window.bento.store.selection] }))

    await p.locator('.d-canvas').focus()
    await p.keyboard.press('F5')
    const moving0 = await state(p)
    ok(moving0?.step === 0 && moving0?.frameId === 'f1' && moving0?.steps === 4, `F5 presents from the first frame in reading order, 4 steps (${JSON.stringify(moving0)})`)
    ok(moving0?.moving === true, 'and travels there: the camera moves, it does not cut')
    await settled(p)
    const chrome = await p.evaluate(() => {
      const c = window.bento.canvas.root.getBoundingClientRect()
      const bar = document.querySelector('.d-bar').getBoundingClientRect()
      return { c: [c.x, c.y, c.width, c.height], v: [innerWidth, innerHeight], bar: bar.width * bar.height, sel: window.bento.store.selection.size }
    })
    ok(chrome.c[0] === 0 && chrome.c[1] === 0 && chrome.c[2] === chrome.v[0] && chrome.c[3] === chrome.v[1] && chrome.bar === 0,
      `the canvas fills the screen and the chrome is gone (${JSON.stringify(chrome)})`)
    ok(chrome.sel === 0, 'nothing is shown selected while presenting')
    centredFit(await margins(p, 'f1'), 'frame One')
    const title = await p.evaluate(() => {
      const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === 'f1')
      const t = n && [...n.querySelectorAll('text')].find((x) => x.textContent.includes('One'))
      const r = t?.getBoundingClientRect()
      return r && { top: r.top, bottom: r.bottom }
    })
    ok(!!title && title.top >= 0 && title.bottom < 200, `its title is on screen (${JSON.stringify(title)})`)
    const counter = await p.evaluate(() => [document.querySelector('.dp-count')?.textContent, document.querySelector('.dp-name')?.textContent])
    ok(counter[0] === '1 of 4' && counter[1] === 'One', `the counter says where the talk is (${JSON.stringify(counter)})`)

    await p.keyboard.press('ArrowRight')
    await settled(p)
    ok((await state(p))?.frameId === 'f2', 'Right goes to frame Two, the next in reading order')
    centredFit(await margins(p, 'f2'), 'frame Two')
    await p.keyboard.press('ArrowLeft')
    await settled(p)
    ok((await state(p))?.frameId === 'f1', 'Left comes back to frame One')
    for (const [key, want] of [['Space', 'f2'], ['PageDown', 'f3'], ['PageUp', 'f2'], ['Backspace', 'f1'], ['ArrowDown', 'f2'], ['ArrowUp', 'f1']]) {
      await p.keyboard.press(key)
      await settled(p)
      const s = await state(p)
      ok(s?.frameId === want, `${key} goes to ${want} (${s?.frameId})`)
    }
    await p.keyboard.press('3')
    await p.keyboard.press('Enter')
    await settled(p)
    ok((await state(p))?.frameId === 'f3', '3 then Enter jumps to the third step')
    await p.keyboard.press('Home')
    await settled(p)
    ok((await state(p))?.step === 0, 'Home goes to the first step')

    // the drawing cannot be edited: not by a drag, keys, the clipboard or a click
    const inside = await midOf(p, 's1')
    await drag(p, inside, { x: inside.x + 220, y: inside.y + 140 }, 8)
    await settled(p)
    for (const key of ['Delete', 'Control+z', 'Meta+z', 'Control+a', 'Control+d', 'r', 'ArrowRight', 'ArrowLeft', 'Control+Shift+z']) { await p.keyboard.press(key); await frames(p) }
    await p.evaluate(() => {
      const dt = new DataTransfer()
      dt.setData('text/plain', 'pasted while presenting')
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    })
    await p.mouse.dblclick(inside.x, inside.y)
    await settled(p)
    await p.keyboard.type('typed')
    await p.keyboard.press('Home')
    await settled(p)
    const still = await p.evaluate(() => ({ json: window.bento.serialize(), depth: window.bento.store.undoDepth, editing: !!document.querySelector('.d-canvas textarea') }))
    ok(still.json === before.json && still.depth === before.depth && !still.editing,
      `a drag, Delete, undo, select all, duplicate, a tool key, a paste, a double-click and typing change nothing (undo depth ${before.depth} → ${still.depth})`)

    // a click goes on; the laser does not
    const c0 = (await state(p))?.step ?? NaN
    await p.mouse.click(700, 300)
    await settled(p)
    ok((await state(p))?.step === c0 + 1, 'a click goes to the next step')
    await p.keyboard.press('l')
    await p.mouse.move(300, 320)
    await p.mouse.move(310, 330)
    await frames(p)
    const dot = await p.evaluate(() => {
      const d = document.querySelector('.dp-dot')
      const r = d?.getBoundingClientRect()
      return d ? { x: r.x + r.width / 2, y: r.y + r.height / 2, on: d.classList.contains('on'), inWorld: !!d.closest('.d-world'), laser: window.bento.presenting().laser } : { on: false }
    })
    ok(dot.on && dot.laser && near(dot.x, 310, 1) && near(dot.y, 330, 1) && !dot.inWorld, `L shows a laser dot at the pointer, in screen space (${JSON.stringify(dot)})`)
    const s1 = (await state(p))?.step ?? NaN
    await p.mouse.click(310, 330)
    await frames(p)
    ok((await state(p))?.step === s1, 'with the laser on a click points, it does not go on')
    await p.keyboard.press('ArrowLeft')
    await settled(p)
    const dot2 = await p.evaluate(() => { const r = document.querySelector('.dp-dot')?.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : { x: NaN, y: NaN } })
    ok(near(dot2.x, dot.x, 0.5) && near(dot2.y, dot.y, 0.5), 'the dot stays where the pointer is while the board moves under it')
    const file = await p.evaluate(() => window.bento.file())
    const json = await p.evaluate(() => window.bento.serialize())
    // the drawing, without its sharing keys: those are random base64, and one
    // file in a hundred has "dp-" in them by chance
    const block = blockOf(file)
    ok(content(json) === content(before.json) && !!block && !/dp-|laser/i.test(content(block)), 'the laser and the talk are not in the drawing or the saved file')

    await p.keyboard.press('Escape')
    await frames(p)
    const after = await p.evaluate(() => ({
      on: window.bento.presenting?.(), cam: { ...window.bento.canvas.cam }, page: window.bento.store.pageId, sel: [...window.bento.store.selection],
      layer: !!document.querySelector('.dp-layer'), bar: document.querySelector('.d-bar').getBoundingClientRect().height,
      focus: document.activeElement === window.bento.canvas.root, json: window.bento.serialize(), depth: window.bento.store.undoDepth,
    }))
    ok(after.on === null && !after.layer && after.bar > 0, 'Escape ends the talk and brings the chrome back')
    ok(isDeepStrictEqual(after.cam, before.cam) && after.page === before.page && isDeepStrictEqual(after.sel, before.sel),
      `and puts back the camera, page and selection exactly (${JSON.stringify([after.cam, after.page, after.sel])})`)
    ok(after.focus && content(after.json) === content(before.json) && after.depth === before.depth, 'focus is on the canvas again, the drawing and its undo as they were')

    // a page with no frames is one step, the whole page; pages cross by a cut
    await p.keyboard.press('End')
    await p.keyboard.press('F5')
    await settled(p)
    await p.keyboard.press('End')
    await settled(p)
    const end = await state(p)
    const both = await p.evaluate(() => {
      const r = (id) => { const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id); return n?.getBoundingClientRect() }
      const a = r('n1'), b = r('n2')
      return a && b && { l: a.left, t: a.top, r: innerWidth - b.right, b: innerHeight - b.bottom }
    })
    ok(end?.pageId === 'p2' && !end.frameId && end.step === 3 && !end.moving, `End goes to the page without frames, cut across pages (${JSON.stringify(end)})`)
    ok(!!both && near(both.l, both.r, 3) && near(both.t, both.b, 3) && Math.min(both.l, both.r, both.t, both.b) >= 15, `the whole page is shown, centred (${JSON.stringify(both)})`)
    await p.keyboard.press('Escape')
    await frames(p)
    ok((await p.evaluate(() => window.bento.store.pageId)) === 'p1', 'leaving from another page comes back to the page there was')

    // F5 on another page starts at that page's first step, not the drawing's;
    // so does Ctrl+Enter, and leaving comes back to that page
    await p.evaluate(() => { window.bento.store.openPage('p2'); window.bento.canvas.root.focus() })
    await frames(p)
    await p.keyboard.press('F5')
    await settled(p)
    const onP2 = await state(p)
    await p.keyboard.press('Escape')
    await frames(p)
    await p.locator('.d-canvas').focus()
    await p.keyboard.press('Control+Enter')
    await settled(p)
    const onP2b = await state(p)
    await p.keyboard.press('Escape')
    await frames(p)
    const backP2 = await p.evaluate(() => window.bento.store.pageId)
    await p.evaluate(() => { window.bento.store.openPage('p1') })
    await frames(p)
    ok(onP2?.pageId === 'p2' && onP2.step === 3 && onP2b?.step === 3 && backP2 === 'p2',
      `F5 (and Ctrl+Enter) on the second page starts at its first step, not the first page's (${JSON.stringify([onP2, onP2b?.step, backP2])})`)

    // Shift+F5 from the frame in view; Mod+Enter starts and ends it as well
    await p.evaluate(() => window.bento.canvas.fit({ x: 1000, y: 40, w: 600, h: 400 }))
    await p.locator('.d-canvas').focus()
    await p.keyboard.press('Shift+F5')
    await settled(p)
    const here = await state(p)
    await p.keyboard.press('Control+Enter')
    await frames(p)
    const ended = await state(p)
    await p.keyboard.press('Control+Enter')
    await settled(p)
    const again = await state(p)
    await p.keyboard.press('Escape')
    await frames(p)
    ok(here?.frameId === 'f2' && ended === null && again?.step === 0 && (await state(p)) === null,
      `Shift+F5 starts at the frame in view; Ctrl+Enter starts from the first and ends it (${JSON.stringify([here?.frameId, ended, again?.step])})`)

    // the bar button, and reduced motion cuts
    await p.emulateMedia({ reducedMotion: 'reduce' })
    await p.getByRole('button', { name: 'Present (F5)' }).click({ timeout: 3000 }).catch(() => {})
    const cut = await state(p)
    ok(cut?.step === 0 && cut.moving === false, `the bar's Present starts it; with reduced motion it cuts (${JSON.stringify(cut)})`)
    centredFit(await margins(p, 'f1'), 'frame One, cut')
    await p.keyboard.press('ArrowRight')
    const cut2 = await state(p)
    ok(cut2?.frameId === 'f2' && cut2.moving === false, 'and Right cuts to the next frame')
    await p.keyboard.press('Escape')
    await frames(p)
    if (await state(p)) {
      // in fullscreen the browser takes Escape itself; the talk ends with it
      await p.waitForFunction(() => !window.bento.presenting(), null, { timeout: 3000 }).catch(() => {})
    }
    ok((await state(p)) === null && (await p.evaluate(() => typeof window.bento.presenting)) === 'function', 'Escape ends it')
    await p.emulateMedia({ reducedMotion: 'no-preference' })

    // a hidden tab runs no frames: the camera still arrives
    await p.evaluate(() => window.bento.present?.(0))
    await settled(p)
    const arrive = await p.evaluate(() => !window.bento.presenter ? {} : new Promise((done) => {
      // freeze requestAnimationFrame, as a hidden tab does
      const raf = window.requestAnimationFrame
      window.requestAnimationFrame = () => 0
      window.bento.presenter.next()
      const t0 = performance.now()
      const look = () => {
        const s = window.bento.presenting()
        if (!s.moving || performance.now() - t0 > 3000) { window.requestAnimationFrame = raf; done({ moving: s.moving, frameId: s.frameId, ms: Math.round(performance.now() - t0) }) } else setTimeout(look, 50)
      }
      look()
    }))
    ok(!arrive.moving && arrive.frameId === 'f2', `with no animation frames the camera still arrives (${JSON.stringify(arrive)})`)
    centredFit(await margins(p, 'f2'), 'frame Two, without frames')
    await p.evaluate(() => window.bento.presenter?.exit())

    // F5 in the middle of a drag: the canvas still holds the pointer, so the
    // rest of the drag must not move the shape under the talk, nor after it
    await p.emulateMedia({ reducedMotion: 'reduce' })
    await p.evaluate(() => { window.bento.store.select([]); window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }) })
    await frames(p)
    const grab0 = await p.evaluate(() => ({ json: window.bento.serialize(), depth: window.bento.store.undoDepth }))
    const at1 = await midOf(p, 's1')
    await p.mouse.move(at1.x, at1.y)
    await p.mouse.down()
    await p.mouse.move(at1.x + 20, at1.y + 10)
    await p.mouse.move(at1.x + 40, at1.y + 20)
    await p.keyboard.press('F5')
    await frames(p)
    for (let i = 1; i <= 6; i++) await p.mouse.move(at1.x + 40 + i * 30, at1.y + 20 + i * 10)
    await p.mouse.up()
    await frames(p)
    const grab1 = await p.evaluate(() => ({ json: window.bento.serialize(), depth: window.bento.store.undoDepth, on: !!window.bento.presenting() }))
    await p.keyboard.press('Escape')
    await frames(p)
    const grab2 = await p.evaluate(() => ({ json: window.bento.serialize(), depth: window.bento.store.undoDepth }))
    ok(grab1.on && grab1.json === grab0.json && grab2.json === grab0.json && grab2.depth === grab0.depth,
      `F5 mid-drag: the drag is put back and the rest of it moves nothing, during the talk or after (${JSON.stringify([grab0.depth, grab1.on, grab1.json === grab0.json, grab2.json === grab0.json, grab2.depth])})`)
    await p.emulateMedia({ reducedMotion: 'no-preference' })

    // the More menu has it too, and a drawing with nothing in it says so
    await p.getByRole('button', { name: 'More' }).click()
    const offered = await p.getByRole('menuitem', { name: /^Present/ }).count()
    await p.keyboard.press('Escape')
    ok(offered === 1, 'More offers Present')
    await p.evaluate(() => window.bento.loadDoc(JSON.stringify({ format: 'bento/draw', version: 1, docId: 'x', title: 'Empty', router: 2, pages: [{ id: 'e', name: 'Empty', shapes: [] }] })))
    await frames(p)
    await p.locator('.d-canvas').focus()
    await p.keyboard.press('F5')
    await frames(p)
    const nothing = await p.evaluate(() => [typeof window.bento.presenting === 'function' ? window.bento.presenting() : 'missing', document.querySelector('.d-toast')?.textContent, !!document.querySelector('.dp-layer')])
    ok(nothing[0] === null && !nothing[2] && /Nothing to present/.test(nothing[1] ?? ''), `an empty drawing is not presented, and says why (${JSON.stringify(nothing)})`)
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()

    // a phone: fitted at 360 px, the controls on screen and 44 px, a swipe goes on and back
    const ph = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true })
    const phReq = [], phErr = []
    await ph.route(/^https?:/, (r) => { phReq.push(r.request().url()); r.abort() })
    const q = await ph.newPage()
    q.on('pageerror', (e) => phErr.push(e.message))
    await q.goto(SHELL_URL)
    await q.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
    await q.evaluate((j) => window.bento.loadDoc(j), JSON.stringify(talk))
    await frames(q)
    await q.evaluate(() => window.bento.present?.())
    await settled(q)
    centredFit(await margins(q, 'f1'), 'frame One at 360 px')
    const pills = await q.evaluate(() => {
      const c = document.querySelector('.dp-controls')?.getBoundingClientRect() ?? { left: -1, right: 1e9 }
      const b = [...document.querySelectorAll('.dp-btn')].map((x) => x.getBoundingClientRect())
      return { l: c.left, r: c.right, w: document.documentElement.scrollWidth, small: b.filter((x) => x.width < 44 || x.height < 44).length, n: b.length }
    })
    ok(pills.l >= 0 && pills.r <= 360 && pills.w <= 360 && pills.small === 0 && pills.n === 4, `the controls fit at 360 px, each 44 px, nothing scrolls sideways (${JSON.stringify(pills)})`)
    const swipe = (x0, x1) => q.evaluate(([x0, x1]) => {
      const l = document.querySelector('.dp-layer') ?? document.body
      const ev = (type, x) => l.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', clientX: x, clientY: 400, bubbles: true, isPrimary: true }))
      ev('pointerdown', x0); ev('pointermove', (x0 + x1) / 2); ev('pointermove', x1); ev('pointerup', x1)
    }, [x0, x1])
    await swipe(300, 80)
    await settled(q)
    const sw1 = await state(q)
    await swipe(80, 300)
    await settled(q)
    const sw2 = await state(q)
    ok(sw1?.frameId === 'f2' && sw2?.frameId === 'f1', `a swipe left goes on and a swipe right comes back (${sw1?.frameId}, ${sw2?.frameId})`)
    ok(phReq.length === 0 && phErr.length === 0, `no request and no page error on the phone (${JSON.stringify([phReq, phErr])})`)
    await ph.close()
  }

  // ─────────────────────────────────── AC. finding your way: Find and the minimap
  if (section('AC. find and the minimap')) {
    const { ctx, p, requests, errors } = await fresh()
    const EVIL = 'url(https://example.invalid/'
    const loaded = await p.evaluate((EVIL) => {
      const d = JSON.parse(window.bento.serialize())
      d.pages = [
        { id: 'p-1', name: 'One', bg: `${EVIL}bg)`, shapes: [
          { id: 'a1', kind: 'rect', x: 0, y: 0, w: 160, h: 80, text: 'Café menu' },
          { id: 'a2', kind: 'rect', x: 400, y: 0, w: 160, h: 80, text: 'Other' },
          { id: 'a3', kind: 'rect', x: 0, y: 200, w: 160, h: 80, text: 'resume plan' },
          { id: 'h', kind: 'rect', x: 800, y: 0, w: 160, h: 80, text: 'x', fill: `${EVIL}fill)`, stroke: `${EVIL}stroke)` },
          { id: 'far', kind: 'rect', x: 20000, y: 15000, w: 160, h: 80, text: 'far CAFE', fill: `${EVIL}far)` },
        ] },
        { id: 'p-2', name: 'Two', shapes: [
          { id: 'b2', kind: 'rect', x: 0, y: 0, w: 160, h: 80, text: 'Résumé' },
          { id: 'b1', kind: 'rect', x: 5000, y: 3000, w: 160, h: 80, text: 'Second cafe' },
        ] },
      ]
      return window.bento.loadDoc(JSON.stringify(d))
    }, EVIL)
    await frames(p)
    // one edit first, so "no undo step" is measured from a depth that is not zero
    await p.evaluate(() => window.bento.add('rect', 3000, 600, 'unrelated'))
    await frames(p)
    const mark0 = await p.evaluate(() => ({ depth: window.bento.store.undoDepth, rev: window.bento.store.revision, doc: window.bento.serialize() }))
    const state = () => p.evaluate(() => {
      const s = window.bento.find.state()
      return { count: s.count, index: s.index, n: s.matches.length, page: window.bento.store.pageId, sel: [...window.bento.store.selection], open: window.bento.find.isOpen }
    })
    /** the camera has stopped moving (a glide is a quarter of a second) */
    const settled = () => p.evaluate(() => new Promise((done) => {
      let last = '', same = 0
      const tick = () => {
        const c = window.bento.canvas.cam
        const now = `${c.x},${c.y},${c.z}`
        same = now === last ? same + 1 : 0
        last = now
        if (same >= 3) done(); else requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }))
    /** is the item wholly on screen, inside the canvas and clear of the find bar? */
    const onScreen = (id) => p.evaluate((id) => {
      const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)
      if (!n) return { ok: false, why: 'not mounted' }
      const r = n.getBoundingClientRect(), c = window.bento.canvas.root.getBoundingClientRect()
      const bar = document.querySelector('.d-findbar')
      const b = bar && !bar.hidden ? bar.getBoundingClientRect() : null
      const under = b && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top
      const inside = r.left >= c.left && r.right <= c.right && r.top >= c.top && r.bottom <= c.bottom
      return { ok: inside && !under, r: [r.left, r.top, r.width, r.height].map(Math.round), z: window.bento.canvas.cam.z }
    }, id)

    ok(loaded === true && (await p.evaluate(() => window.bento.store.pageId)) === 'p-1', 'a drawing of two pages is open on its first')
    const has = await p.evaluate(() => typeof window.bento.find?.state === 'function' && typeof window.bento.minimap?.frame === 'function' && !!document.querySelector('.d-findbar') && !!document.querySelector('.d-map'))
    ok(has, 'the app has a find bar and a minimap (window.bento.find, window.bento.minimap)')
    if (!has) await ctx.close()
    else {
      await p.focus('.d-canvas')
      await p.keyboard.press('Control+f')
      const opened = await p.evaluate(() => ({ open: window.bento.find.isOpen, focus: document.activeElement?.className, label: document.activeElement?.getAttribute('aria-label'),
        live: document.querySelector('.d-findn')?.getAttribute('aria-live'), role: document.querySelector('.d-findbar')?.getAttribute('role') }))
      ok(opened.open && opened.focus === 'd-findq' && !!opened.label && opened.live === 'polite' && opened.role === 'search',
        `Ctrl+F on the canvas opens a labelled find bar with its count in a live region, and the field has the focus (${JSON.stringify(opened)})`)
      await p.keyboard.type('cafe')
      await p.waitForFunction(() => window.bento.find.state().count === '1 of 3', null, { timeout: 5000 }).catch(() => {})
      let s = await state()
      ok(s.count === '1 of 3' && s.page === 'p-1' && isDeepStrictEqual(s.sel, ['a1']),
        `"cafe" finds "Café menu", "far CAFE" and "Second cafe" on both pages; the first is selected (${JSON.stringify(s)})`)
      await settled()
      const rings = await p.evaluate(() => document.querySelectorAll('.d-overlay .d-found').length)
      ok(rings >= 1, `the matches on this page have a ring (${rings})`)

      await p.keyboard.press('Enter')
      await settled()
      s = await state()
      let seen = await onScreen('far')
      ok(s.count === '2 of 3' && isDeepStrictEqual(s.sel, ['far']) && seen.ok, `Enter goes to the next one, far across the page, and shows it (${JSON.stringify([s, seen])})`)
      ok(seen.z >= 0.8 - 1e-9 && seen.z <= 1.5, `at a zoom its words can be read at, and no closer than 1.5 (${seen.z})`)

      await p.keyboard.press('Enter')
      await settled()
      s = await state()
      seen = await onScreen('b1')
      ok(s.count === '3 of 3' && s.page === 'p-2' && isDeepStrictEqual(s.sel, ['b1']) && seen.ok,
        `the next one is on the other page: the page is switched, the match selected and shown (${JSON.stringify([s, seen])})`)
      const tabs = await p.evaluate(() => [...document.querySelectorAll('.d-tab[aria-selected="true"]')].map((t) => t.textContent))
      ok(isDeepStrictEqual(tabs, ['Two']), `the page tabs say so (${JSON.stringify(tabs)})`)

      await p.keyboard.press('Shift+Enter')
      await settled()
      s = await state()
      ok(s.count === '2 of 3' && s.page === 'p-1' && isDeepStrictEqual(s.sel, ['far']), `Shift+Enter goes back, across the pages (${JSON.stringify(s)})`)
      await p.keyboard.press('ArrowDown')
      await p.keyboard.press('ArrowDown')
      await settled()
      s = await state()
      ok(s.count === '1 of 3' && isDeepStrictEqual(s.sel, ['a1']), `the arrows step too, and the last wraps to the first (${JSON.stringify(s)})`)

      await p.fill('.d-findq', 'RÉSUMÉ')
      await p.waitForFunction(() => window.bento.find.state().query === 'RÉSUMÉ', null, { timeout: 5000 }).catch(() => {})
      await settled()
      s = await state()
      ok(s.n === 2 && s.count === '1 of 2' && isDeepStrictEqual(s.sel, ['a3']), `case and accents do not matter either way: "RÉSUMÉ" finds "resume plan" and "Résumé" (${JSON.stringify(s)})`)
      await p.fill('.d-findq', 'zzz-nothing')
      await p.waitForFunction(() => window.bento.find.state().query === 'zzz-nothing', null, { timeout: 5000 }).catch(() => {})
      s = await state()
      ok(s.n === 0 && s.count === 'No matches' && isDeepStrictEqual(s.sel, ['a3']), `no match says so, and leaves the selection (${JSON.stringify(s)})`)
      await p.fill('.d-findq', 'cafe')
      await p.waitForFunction(() => window.bento.find.state().query === 'cafe', null, { timeout: 5000 }).catch(() => {})
      await p.keyboard.press('Enter')
      await settled()
      await p.keyboard.press('Escape')
      await frames(p)
      const closed = await p.evaluate(() => ({ open: window.bento.find.isOpen, focus: document.activeElement === window.bento.canvas.root,
        sel: [...window.bento.store.selection], rings: document.querySelectorAll('.d-overlay .d-found').length }))
      ok(!closed.open && closed.focus && isDeepStrictEqual(closed.sel, ['far']) && closed.rings === 0,
        `Escape closes it, the canvas has the focus back, the last match stays selected and the rings go (${JSON.stringify(closed)})`)
      const mark1 = await p.evaluate(() => ({ depth: window.bento.store.undoDepth, rev: window.bento.store.revision, doc: window.bento.serialize() }))
      ok(mark1.depth === mark0.depth && mark1.rev === mark0.rev && mark1.doc === mark0.doc, `searching edited nothing: no undo step, no revision, the same document (${mark0.depth} → ${mark1.depth})`)

      // the browser's own Find is left alone outside the canvas
      const elsewhere = await p.evaluate(() => {
        const title = document.querySelector('.d-title')
        title.focus()
        let prevented = null
        const spy = (e) => { if (e.key.toLowerCase() === 'f') prevented = e.defaultPrevented }
        addEventListener('keydown', spy)
        title.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }))
        removeEventListener('keydown', spy)
        return { prevented, open: window.bento.find.isOpen }
      })
      ok(elsewhere.prevented === false && !elsewhere.open, `in the title field, Ctrl+F is the browser's (${JSON.stringify(elsewhere)})`)

      // ── the minimap
      await p.focus('.d-canvas')
      const map0 = await p.evaluate(() => {
        const m = document.querySelector('.d-map')
        const b = [...document.querySelectorAll('.d-zoom button')].find((x) => x.getAttribute('aria-pressed') !== null)
        return { on: window.bento.minimap.on, shown: !!m && !m.hidden && m.getBoundingClientRect().width > 0, hidden: m?.getAttribute('aria-hidden'), name: b?.getAttribute('aria-label'), pressed: b?.getAttribute('aria-pressed') }
      })
      ok(!map0.on && !map0.shown && !!map0.name && map0.pressed === 'false',
        `even a wide window starts without the minimap, its named toggle not pressed: the board's corner is the drawing's (${JSON.stringify(map0)})`)
      await p.click('.d-zoom [aria-pressed]')
      await frames(p)
      await p.focus('.d-canvas')
      const map1 = await p.evaluate(() => {
        const m = document.querySelector('.d-map')
        return { on: window.bento.minimap.on, shown: !!m && !m.hidden && m.getBoundingClientRect().width > 0, hidden: m?.getAttribute('aria-hidden'), pressed: document.querySelector('.d-zoom [aria-pressed]')?.getAttribute('aria-pressed') }
      })
      ok(map1.on && map1.shown && map1.hidden === 'true' && map1.pressed === 'true',
        `the toggle shows it, hidden from assistive technology, and says it is pressed (${JSON.stringify(map1)})`)
      /** where a page point is on the map, in viewport pixels */
      const onMap = (pt) => p.evaluate((pt) => {
        const f = window.bento.minimap.frame()
        const r = document.querySelector('.d-map canvas').getBoundingClientRect()
        return { x: r.left + (pt.x - f.x) * f.s + f.ox, y: r.top + (pt.y - f.y) * f.s + f.oy, s: f.s }
      }, pt)
      const centre = () => p.evaluate(() => {
        const c = window.bento.canvas
        return { x: c.cam.x + c.root.clientWidth / 2 / c.cam.z, y: c.cam.y + c.root.clientHeight / 2 / c.cam.z, z: c.cam.z }
      })
      const target = { x: 12000, y: 9000 }
      const at = await onMap(target)
      const z0 = (await centre()).z
      await p.mouse.click(at.x, at.y)
      await frames(p)
      let c = await centre()
      ok(near(c.x, target.x, 1 / at.s) && near(c.y, target.y, 1 / at.s) && c.z === z0,
        `a click on the map puts that point in the middle of the canvas, at the same zoom (${Math.round(c.x)},${Math.round(c.y)} for ${target.x},${target.y}; one map pixel is ${Math.round(1 / at.s)})`)

      /** is the viewport rectangle drawn where the camera says? Read from the map's pixels. */
      const rectDrawn = () => p.evaluate(() => {
        const cv = document.querySelector('.d-map canvas')
        const g = cv.getContext('2d')
        const f = window.bento.minimap.frame()
        const v = window.bento.canvas.viewBox()
        const k = cv.width / cv.getBoundingClientRect().width
        const blue = (x, y) => {
          const d = g.getImageData(Math.round(x * k) - 2, Math.round(y * k) - 2, 5, 5).data
          for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 180 && d[i + 2] - d[i] > 100) return true
          return false
        }
        const x0 = (v.x - f.x) * f.s + f.ox, y0 = (v.y - f.y) * f.s + f.oy
        const w = v.w * f.s, h = v.h * f.s
        return { left: blue(x0, y0 + h / 2), top: blue(x0 + w / 2, y0), at: [x0, y0, w, h].map((n) => Math.round(n)) }
      })
      const before = await rectDrawn()
      const c0 = await toClient(p, { x: c.x, y: c.y })
      await p.mouse.move(c0.x, c0.y)
      await p.mouse.wheel(0, 900)
      await p.mouse.wheel(900, 0)
      await frames(p)
      await frames(p)
      const after = await rectDrawn()
      const moved = after.at[0] !== before.at[0] || after.at[1] !== before.at[1]
      const stale = await p.evaluate((was) => {
        const cv = document.querySelector('.d-map canvas'), g = cv.getContext('2d')
        const k = cv.width / cv.getBoundingClientRect().width
        const d = g.getImageData(Math.round(was[0] * k) - 1, Math.round((was[1] + was[3] / 2) * k) - 1, 3, 3).data
        for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 180 && d[i + 2] - d[i] > 100) return true
        return false
      }, before.at)
      ok(before.left && before.top && moved && after.left && after.top && !stale,
        `the viewport rectangle is drawn where the camera is, and follows a pan (${JSON.stringify([before, after, stale])})`)

      // drag the rectangle: the camera follows by the same distance on the page
      c = await centre()
      const grip = await onMap(c)
      await p.mouse.move(grip.x, grip.y)
      await p.mouse.down()
      await p.mouse.move(grip.x + 10, grip.y + 6, { steps: 4 })
      await p.mouse.move(grip.x + 20, grip.y + 12, { steps: 4 })
      await p.mouse.up()
      await frames(p)
      const c2 = await centre()
      ok(near(c2.x - c.x, 20 / grip.s, 1.5 / grip.s) && near(c2.y - c.y, 12 / grip.s, 1.5 / grip.s),
        `dragging the rectangle moves the camera with it, from where it was taken (${Math.round(c2.x - c.x)},${Math.round(c2.y - c.y)} for ${Math.round(20 / grip.s)},${Math.round(12 / grip.s)})`)
      const zA = (await centre()).z
      await p.mouse.move(grip.x, grip.y)
      await p.mouse.wheel(0, -300)
      await frames(p)
      const zB = (await centre()).z
      ok(zB > zA, `the wheel over the map zooms the canvas (${zA.toFixed(3)} → ${zB.toFixed(3)})`)

      // a hostile colour never reaches a style, and nothing was asked for
      const styled = await p.evaluate(() => [...document.querySelectorAll('[style]')].map((n) => n.getAttribute('style')).filter((v) => /url\(|example\.invalid/i.test(v)))
      ok(styled.length === 0, `no url() colour from the drawing is in any style (${JSON.stringify(styled)})`)

      // a match the minimap floats over is not "in view": it is brought out
      const covered = await p.evaluate(async () => {
        const c = window.bento.canvas, s = window.bento.store.page.shapes.find((x) => x.id === 'a3')
        const m = document.querySelector('.d-map').getBoundingClientRect(), r = c.root.getBoundingClientRect()
        c.setCamera({ x: s.x + s.w / 2 - (m.left + m.width / 2 - r.left), y: s.y + s.h / 2 - (m.top + m.height / 2 - r.top), z: 1 })
        await new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(d)))
        const box = () => [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === 'a3')?.getBoundingClientRect()
        const hit = (b) => !!b && b.left < m.right && b.right > m.left && b.top < m.bottom && b.bottom > m.top
        const was = hit(box())
        window.bento.find.open()
        window.bento.find.search('resume plan')
        return { was }
      })
      await settled()
      const uncovered = await p.evaluate(() => {
        const m = document.querySelector('.d-map').getBoundingClientRect()
        const b = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === 'a3')?.getBoundingClientRect()
        return { sel: [...window.bento.store.selection], under: !b || (b.left < m.right && b.right > m.left && b.top < m.bottom && b.bottom > m.top) }
      })
      ok(covered.was && isDeepStrictEqual(uncovered.sel, ['a3']) && !uncovered.under,
        `a match under the minimap is brought out from under it (${JSON.stringify([covered, uncovered])})`)
      // an input method's Enter chooses its words; it is not "next match"
      const ime = await p.evaluate(async () => {
        window.bento.find.search('cafe')
        const i0 = window.bento.find.state().index
        const q = document.querySelector('.d-findq')
        for (const key of ['Enter', 'ArrowDown']) q.dispatchEvent(new KeyboardEvent('keydown', { key, keyCode: 229, isComposing: true, bubbles: true, cancelable: true }))
        await new Promise((d) => setTimeout(d, 50))
        const i1 = window.bento.find.state().index
        q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
        const i2 = window.bento.find.state().index
        window.bento.find.close()
        return [i0, i1, i2]
      })
      ok(ime[0] === ime[1] && ime[2] !== ime[1], `Enter and the arrows while an input method composes do not step; a plain Enter does (${JSON.stringify(ime)})`)

      // shown or hidden is the reader's, kept by the browser
      await p.focus('.d-canvas')
      await p.keyboard.press('Alt+Shift+M')
      await frames(p)
      const off = await p.evaluate(() => ({ on: window.bento.minimap.on, hidden: document.querySelector('.d-map').hidden,
        pressed: document.querySelector('.d-zoom [aria-pressed]')?.getAttribute('aria-pressed'), file: window.bento.serialize().includes('minimap') }))
      ok(!off.on && off.hidden && off.pressed === 'false' && !off.file, `Alt+Shift+M hides it; the toggle says so; the file knows nothing of it (${JSON.stringify(off)})`)
      await p.reload()
      await p.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
      await frames(p)
      const kept = await p.evaluate(() => ({ on: window.bento.minimap.on, hidden: document.querySelector('.d-map').hidden }))
      ok(!kept.on && kept.hidden, `it stays hidden when the file is opened again (${JSON.stringify(kept)})`)
      await p.click('.d-zoom [aria-pressed]')
      await frames(p)
      const back = await p.evaluate(() => ({ on: window.bento.minimap.on, hidden: document.querySelector('.d-map').hidden }))
      ok(back.on && !back.hidden, `and the button shows it again (${JSON.stringify(back)})`)

      ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
      await ctx.close()

      // a phone starts without it
      const ph = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
      await ph.route(/^https?:/, (r) => r.abort())
      const q = await ph.newPage()
      await q.goto(SHELL_URL)
      await q.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
      const phone = await q.evaluate(() => ({ on: window.bento.minimap.on, hidden: document.querySelector('.d-map').hidden, scroll: document.documentElement.scrollWidth <= innerWidth }))
      ok(!phone.on && phone.hidden && phone.scroll, `a phone starts without the minimap, and nothing scrolls sideways (${JSON.stringify(phone)})`)
      await ph.close()

      // at 1024 px the welcome drawing is not covered: no minimap until asked
      const lap = await browser.newContext({ viewport: { width: 1024, height: 768 } })
      await lap.route(/^https?:/, (r) => r.abort())
      const l = await lap.newPage()
      await l.goto(SHELL_URL)
      await l.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
      await frames(l)
      const laptop = await l.evaluate(() => {
        const m = document.querySelector('.d-map')
        const mr = m && !m.hidden ? m.getBoundingClientRect() : null
        const under = mr && mr.width > 0 ? [...document.querySelectorAll('.d-world .d-item')].filter((n) => {
          const r = n.getBoundingClientRect()
          return r.left < mr.right && r.right > mr.left && r.top < mr.bottom && r.bottom > mr.top
        }).length : 0
        return { on: window.bento.minimap.on, hidden: !!m?.hidden, under }
      })
      ok(!laptop.on && laptop.hidden && laptop.under === 0, `at 1024 px the welcome drawing opens with no minimap over any of it (${JSON.stringify(laptop)})`)

      // shown, in the dark theme: the map is the app's dark chrome, and a kind
      // it does not know (here a newer build's, black-outlined) is a faint
      // outline, not a solid bar
      await l.evaluate(() => window.bento.loadDoc(JSON.stringify({ format: 'bento/draw', version: 1, router: 2, title: 'm', pages: [{ id: 'p', name: 'P', shapes: [
        { id: 'k', kind: 'rect', x: 0, y: 0, w: 400, h: 400, fill: '#FFE08A' },
        { id: 'u', kind: 'scribble-from-the-future', x: 600, y: 0, w: 400, h: 400, stroke: '#000000', fill: '#000000' },
        { id: 'n', kind: 'ellipse', x: 1200, y: 0, w: 400, h: 400, fill: 'none', stroke: '#000000', sw: 6 },
      ] }] })))
      // the camera well away from the items, so its tinted rectangle is not
      // over them (after the frame in which the new page is given its view)
      await frames(l)
      await l.evaluate(() => { window.bento.minimap.show(true); window.bento.canvas.setCamera({ x: 4000, y: 3000, z: 2 }) })
      await frames(l)
      await frames(l)
      /** the map's pixels: the commonest colour (its paper), and the colour at the middle of each item */
      const mapPixels = () => l.evaluate(() => {
        const cv = document.querySelector('.d-map canvas'), g = cv.getContext('2d')
        const f = window.bento.minimap.frame()
        const k = cv.width / cv.getBoundingClientRect().width
        const d = g.getImageData(0, 0, cv.width, cv.height).data
        const count = new Map()
        for (let i = 0; i < d.length; i += 4) { const key = `${d[i]},${d[i + 1]},${d[i + 2]}`; count.set(key, (count.get(key) || 0) + 1) }
        const paper = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number)
        const at = (id) => {
          const s = window.bento.store.page.shapes.find((x) => x.id === id)
          const x = Math.round(((s.x + s.w / 2 - f.x) * f.s + f.ox) * k), y = Math.round(((s.y + s.h / 2 - f.y) * f.s + f.oy) * k)
          return [...g.getImageData(x, y, 1, 1).data.slice(0, 3)]
        }
        return { paper, known: at('k'), unknown: at('u'), unfilled: at('n'), theme: document.documentElement.dataset.theme }
      })
      const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
      const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 6)
      const light = await mapPixels()
      ok(same(light.known, [0xff, 0xe0, 0x8a]) && same(light.unknown, light.paper) && same(light.unfilled, light.paper) && lum(light.paper) > 200,
        `on the map a known filled shape is its fill; a kind it does not know and an unfilled outline are faint outlines, their middles the paper, never a black block (${JSON.stringify(light)})`)
      await l.emulateMedia({ colorScheme: 'dark' })
      await l.waitForFunction(() => document.documentElement.dataset.theme === 'dark', null, { timeout: 5000 }).catch(() => {})
      await frames(l)
      await frames(l)
      const dark = await mapPixels()
      const dm = await l.evaluate(() => getComputedStyle(document.querySelector('.d-map')).backgroundColor)
      ok(dark.theme === 'dark' && lum(dark.paper) < 70 && same(dark.known, [0xff, 0xe0, 0x8a]) && same(dark.unknown, dark.paper) && !/247, 248, 250/.test(dm),
        `in the dark theme the map's paper and box are the app's dark chrome, the drawing's own fill is kept (${JSON.stringify({ dark, box: dm })})`)
      await lap.close()
    }
  }

  // ─────────────────────────────────────────────────────── AE. style presets
  if (section('AE. style presets')) {
    const { ctx, p, requests, errors } = await fresh()
    /** Click a control of the bar; a control that is not there is a red row further on, not a crash. */
    const press = (q, sel) => q.locator(sel).click({ timeout: 5000 }).then(() => true, () => false)
    await p.evaluate(() => {
      const d = JSON.parse(window.bento.serialize())
      d.pages = [{ id: 'p-1', name: 'AE', shapes: [] }]
      window.bento.loadDoc(JSON.stringify(d))
      window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 })
    })
    await frames(p)
    // a rectangle in hand, nothing selected: the bar offers the new shapes' style
    await p.evaluate(() => window.bento.canvas.setTool({ t: 'place', kind: 'rect' }))
    await frames(p)
    const offered = await p.evaluate(() => {
      const bar = [...document.querySelectorAll('.d-props, .d-format')].find((n) => !n.hidden && n.getBoundingClientRect().height > 0)
      return { shown: !!bar && !bar.hidden && bar.getBoundingClientRect().height > 0, caption: bar?.querySelector('.d-presets .d-caption')?.textContent }
    })
    ok(offered.shown && offered.caption === 'For new shapes', `with a tool in hand the bar offers the style for new shapes (${JSON.stringify(offered)})`)
    await press(p, ':is(.d-props, .d-format) [aria-label="Size: Extra large"]:visible')
    await frames(p)
    const kept = await p.evaluate(() => localStorage.getItem('bento-draw-new-style'))
    const pressed = await p.locator(':is(.d-props, .d-format) [aria-label="Size: Extra large"]:visible').getAttribute('aria-pressed', { timeout: 5000 }).catch(() => null)
    ok(JSON.parse(kept ?? '{}').size === 'xl' && pressed === 'true', `XL is pressed and kept by this browser (${kept})`)
    const at = await toClient(p, { x: 300, y: 200 })
    const n0 = (await items(p)).length
    await p.mouse.click(at.x, at.y)
    await frames(p)
    const made = (await items(p)).filter((x) => x.kind === 'rect')
    ok(made.length === 1 && n0 === 0 && made[0].sw === 5 && made[0].size === 24, `the next rectangle is XL: line 5, label 24 (${JSON.stringify(made[0])})`)
    const r = made[0]
    const geo = await rectOf(p, r.id)
    ok(!!geo && near(geo.w, r.w) && near(geo.h, r.h), `it is on screen at its own size (${JSON.stringify(geo)})`)

    // hatched: a pattern in the shape's own node, named by its fill
    await p.evaluate((id) => window.bento.select([id]), r.id)
    await frames(p)
    const d0 = await p.evaluate(() => window.bento.store.undoDepth)
    await press(p, ':is(.d-props, .d-format) [aria-label="Fill style: Hatched"]:visible')
    await frames(p)
    const hatchOf = (q, id) => q.evaluate((id) => {
      const node = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)
      const body = node?.querySelector(':scope > path')
      const ref = /^url\(#([a-z0-9_]+)\)$/.exec(body?.getAttribute('fill') ?? '')
      const pat = ref ? document.getElementById(ref[1]) : null
      const box = pat ? pat.querySelector('path').getBoundingClientRect() : null
      return { ref: ref?.[1] ?? null, isPattern: pat?.localName === 'pattern', inNode: !!pat && node.contains(pat), lines: !!box }
    }, id)
    const h1 = await hatchOf(p, r.id)
    const d1 = await p.evaluate(() => window.bento.store.undoDepth)
    ok((await item(p, r.id)).fillStyle === 'hatch' && d1 === d0 + 1, `Hatched writes fillStyle "hatch" as one undo step (${d0} → ${d1})`)
    ok(h1.ref && h1.isPattern && h1.inNode, `its fill names a <pattern> held by its own node (${JSON.stringify(h1)})`)
    const fileH = join(dir, 'hatch.bento.html')
    writeFileSync(fileH, await p.evaluate(() => window.bento.file()))
    const o = await fresh(pathToFileURL(fileH).href)
    await o.p.evaluate(() => window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }))
    await frames(o.p)
    const h2 = await hatchOf(o.p, r.id)
    ok((await item(o.p, r.id)).fillStyle === 'hatch' && h2.isPattern && h2.inNode, `saved and opened again, it is still hatched (${JSON.stringify(h2)})`)
    await o.ctx.close()

    // Sketch on a selection of two: one undo step
    await p.evaluate(() => {
      window.bento.store.change(() => {
        window.bento.store.page.shapes.push(
          { id: 'hol', kind: 'rect', x: 0, y: 400, w: 200, h: 120, fillStyle: 'none' },
          { id: 'two', kind: 'ellipse', x: 400, y: 400, w: 140, h: 90 },
        )
      })
      window.bento.select(['hol', 'two'])
    })
    await frames(p)
    const s0 = await p.evaluate(() => window.bento.store.undoDepth)
    await press(p, ':is(.d-props, .d-format) [aria-label="Sketch: lines drawn by hand"]:visible')
    await frames(p)
    const s1 = await p.evaluate(() => window.bento.store.undoDepth)
    const both = (await items(p)).filter((x) => x.id === 'hol' || x.id === 'two').map((x) => x.look)
    const passes = await p.evaluate(() => [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === 'two').querySelectorAll('path[fill="none"]').length)
    ok(both.join() === 'sketch,sketch' && s1 === s0 + 1 && passes === 2, `Sketch on two shapes is one undo step, drawn in two passes (${JSON.stringify([both, s0, s1, passes])})`)
    await p.evaluate(() => window.bento.store.undo())
    await frames(p)
    const undone = (await items(p)).filter((x) => x.id === 'hol' || x.id === 'two').map((x) => x.look ?? '-')
    ok(undone.join() === '-,-', `one undo takes it off both (${JSON.stringify(undone)})`)
    await p.evaluate(() => { window.bento.store.redo(); window.bento.select([]) })
    await frames(p)

    // hit testing reads the clean outline: the unfilled sketch is hit on its edge, not through its middle
    await p.evaluate(() => window.bento.canvas.setCamera({ x: -200, y: 200, z: 1 }))
    await frames(p)
    const edgePt = await toClient(p, { x: 0, y: 460 })
    await p.mouse.click(edgePt.x, edgePt.y)
    await frames(p)
    const onEdge = await p.evaluate(() => [...window.bento.store.selection])
    await p.evaluate(() => window.bento.select([]))
    await frames(p)
    const mid = await toClient(p, { x: 100, y: 460 })
    await p.mouse.click(mid.x, mid.y)
    await frames(p)
    const inMiddle = await p.evaluate(() => [...window.bento.store.selection])
    const sketched = (await items(p)).filter((x) => x.look === 'sketch').map((x) => x.id).sort()
    const filledMid = await toClient(p, { x: 470, y: 445 })
    await p.mouse.click(filledMid.x, filledMid.y)
    await frames(p)
    const onFilled = await p.evaluate(() => [...window.bento.store.selection])
    ok(sketched.join() === 'hol,two' && onEdge.join() === 'hol' && inMiddle.length === 0 && onFilled.join() === 'two',
      `a sketched shape is hit at its clean outline, an unfilled one not through its middle (${JSON.stringify([sketched, onEdge, inMiddle, onFilled])})`)

    // the fill colour swatches keep working after a fill style: "No fill" empties a half-filled shape
    await p.evaluate(() => window.bento.select(['two']))
    await frames(p)
    await press(p, ':is(.d-props, .d-format) [aria-label="Fill style: Semi-transparent"]:visible')
    await frames(p)
    const bodyFill = () => p.evaluate(() => {
      const b = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === 'two')?.querySelector(':scope > path')
      return [b?.getAttribute('fill') ?? null, b?.getAttribute('fill-opacity') ?? null]
    })
    const half = await bodyFill()
    await press(p, ':is(.d-props, .d-format) [aria-label="Fill: No fill"]:visible')
    await frames(p)
    const emptied = await bodyFill()
    const pressedNone = await p.locator(':is(.d-props, .d-format) [aria-label="Fill style: No fill"]:visible').getAttribute('aria-pressed', { timeout: 5000 }).catch(() => null)
    await p.evaluate(() => window.bento.select([]))
    await frames(p)
    await p.mouse.click(filledMid.x, filledMid.y)
    await frames(p)
    const throughEmpty = await p.evaluate(() => [...window.bento.store.selection])
    ok(half[1] === '0.5' && emptied[0] === 'none' && emptied[1] === null && pressedNone === 'true' && throughEmpty.length === 0,
      `"No fill" from the swatches empties a semi-transparent shape, says so, and it is hit as hollow (${JSON.stringify([half, emptied, pressedNone, throughEmpty])})`)

    // a size on free text keeps the line its owner gave it
    await p.evaluate(() => {
      window.bento.store.change(() => { window.bento.store.page.shapes.push({ id: 'tx', kind: 'text', x: 0, y: 700, w: 200, h: 40, text: 'words', stroke: '#1E2A3A', sw: 1.5 }) })
      window.bento.select(['tx'])
    })
    await frames(p)
    await press(p, ':is(.d-props, .d-format) [aria-label="Size: Large"]:visible')
    await frames(p)
    const tx = await item(p, 'tx')
    ok(tx.sw === 1.5 && tx.size === 21, `Large on free text with a line keeps the line (${JSON.stringify(tx)})`)
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ──────────────────────────────────────────────────────── AG. comments
  if (section('AG. comments')) {
    const { ctx, p, requests, errors } = await fresh()
    const review = {
      format: 'bento/draw', version: 1, docId: '5c0f7d2a-8e14-4b6b-9f3a-0d4c2b1e7a90', title: 'Review', router: 2,
      pages: [
        { id: 'p1', name: 'Board', shapes: [
          { id: 's1', kind: 'process', x: 200, y: 150, w: 160, h: 80, text: 'Box' },
          { id: 's2', kind: 'process', x: 600, y: 150, w: 160, h: 80, text: 'Other' },
        ] },
        { id: 'p2', name: 'Second', shapes: [] },
      ],
    }
    await p.evaluate((j) => window.bento.loadDoc(j), JSON.stringify(review))
    await frames(p)
    await p.evaluate(() => window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }))
    await frames(p)
    const threads = () => p.evaluate(() => JSON.parse(JSON.stringify(window.bento.threads())))
    const pinBox = (q, id) => q.evaluate((id) => {
      const n = [...document.querySelectorAll('.d-pins .d-pin')].find((x) => x.dataset.id === id)
      if (!n) return null
      const r = n.getBoundingClientRect()
      return r.width ? { left: r.left, bottom: r.bottom, w: r.width, h: r.height, text: n.textContent } : null
    }, id)
    const pins = (q) => q.evaluate(() => document.querySelectorAll('.d-pins .d-pin:not(.new)').length)
    const pop = p.locator('.d-cpop')
    const atCorner = (b, c, label) => ok(!!b && near(b.left, c.x + 4) && near(b.bottom, c.y - 4) && near(b.w, 26) && near(b.h, 26),
      `${label}: the pin's point is 4 px off the corner, 26 px whatever the zoom (pin ${JSON.stringify(b)}, corner ${JSON.stringify(c)})`)

    // on a shape, by keyboard: select, Alt+Shift+C, write, sign, post
    await p.evaluate(() => window.bento.select(['s1']))
    await frames(p)
    await p.locator('.d-canvas').focus()
    await p.keyboard.press('Alt+Shift+C')
    await frames(p)
    ok(await pop.count() === 1 && await p.evaluate(() => document.activeElement?.classList.contains('d-ctext')) && (await p.evaluate(() => window.bento.canvas.tool.t)) === 'select',
      'Alt+Shift+C on a selected shape opens a new comment with the caret in it, and leaves the connector tool alone')
    await pop.locator('textarea').fill('Is this the right box?')
    await pop.getByRole('button', { name: 'Comment', exact: true }).click()
    ok(await pop.locator('.d-err').textContent() !== '' && (await threads()).length === 0, 'without a name nothing is posted, and it says why')
    await pop.getByRole('textbox', { name: 'Your name' }).fill('Reviewer')
    const depth0 = await p.evaluate(() => window.bento.store.undoDepth)
    await pop.getByRole('button', { name: 'Comment', exact: true }).click()
    await frames(p)
    let th = await threads()
    const id = th[0]?.root.id
    ok(th.length === 1 && th[0].root.el === 's1' && th[0].root.page === 'p1' && th[0].root.author === 'Reviewer' && th[0].root.text === 'Is this the right box?'
      && await p.evaluate(() => window.bento.store.undoDepth) === depth0 + 1, `posted on the shape, signed, as one undo step (${JSON.stringify(th[0]?.root)})`)
    atCorner(await pinBox(p, id), await toClient(p, { x: 360, y: 150 }), 'on the shape')
    ok((await pinBox(p, id))?.text === '1', 'numbered 1')
    await p.evaluate(() => window.bento.canvas.setCamera({ x: 100, y: 50, z: 2 }))
    await frames(p)
    atCorner(await pinBox(p, id), await toClient(p, { x: 360, y: 150 }), 'zoomed in two times')
    await p.evaluate(() => window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }))
    await p.evaluate(() => window.bento.store.change(() => { const s = window.bento.store.page.shapes.find((x) => x.id === 's1'); s.x = 240; s.y = 300 }))
    await frames(p)
    atCorner(await pinBox(p, id), await toClient(p, { x: 400, y: 300 }), 'the shape moved, and the pin with it')

    // reply; undo and redo by keyboard once the thread is closed
    await pop.locator('textarea').fill('Yes, keep it.')
    await pop.getByRole('button', { name: 'Reply', exact: true }).click()
    await frames(p)
    th = await threads()
    ok(th[0].replies.length === 1 && th[0].replies[0].text === 'Yes, keep it.' && th[0].replies[0].author === 'Reviewer' && await pop.locator('.d-centry').count() === 2,
      'a reply is listed under the comment')
    await p.keyboard.press('Escape')
    await frames(p)
    ok(await pop.count() === 0 && await p.evaluate(() => document.activeElement === window.bento.canvas.root), 'Escape closes the thread and gives the keys back to the canvas')
    await p.keyboard.press('Control+z')
    const undone = (await threads())[0].replies.length
    await p.keyboard.press('Control+Shift+z')
    ok(undone === 0 && (await threads())[0].replies.length === 1, 'the reply is one undo step, and comes back on redo')

    // resolve: gone from the canvas and from Unresolved; Resolved lists it; reopen from there
    await p.locator(`.d-pin[data-id="${id}"]`).click()
    await pop.getByRole('button', { name: 'Resolve', exact: true }).click()
    await frames(p)
    ok((await threads())[0].root.resolved === true && await pop.count() === 0 && await pins(p) === 0, 'Resolve puts the thread away: its pin leaves the canvas')
    await p.locator('.d-bar').getByRole('button', { name: 'Comments', exact: true }).click()
    await frames(p)
    const panel = p.locator('.d-cpanel')
    const rowsShown = () => panel.locator('.d-crow').count()
    ok(await panel.isVisible() && await rowsShown() === 0 && /Unresolved 0/.test(await panel.locator('.d-cfilter').textContent()), 'the panel opens on Unresolved, which no longer lists it')
    await panel.getByRole('button', { name: /^Resolved/ }).click()
    await frames(p)
    ok(await rowsShown() === 1 && await pins(p) === 1, 'Resolved lists it, and shows its pin again')
    await panel.locator('.d-crow').click()
    await frames(p)
    await pop.getByRole('button', { name: 'Reopen', exact: true }).click()
    await panel.getByRole('button', { name: /^Unresolved/ }).click()
    await frames(p)
    ok(!(await threads())[0].root.resolved && await rowsShown() === 1 && await pins(p) === 1, 'Reopen brings it back to Unresolved and to the canvas')

    // a comment at a point, with the tool and a click on empty paper
    await p.keyboard.press('Escape')
    await p.locator('.d-bar').getByRole('button', { name: 'Comment (Alt+Shift+C)' }).click()
    const spot = await toClient(p, { x: 700, y: 500 })
    const was = await p.evaluate(() => JSON.stringify([[...window.bento.store.selection], window.bento.store.undoDepth, window.bento.store.page.shapes]))
    await p.mouse.click(spot.x, spot.y)
    await frames(p)
    ok(await pop.count() === 1 && /Commenting as Reviewer/.test(await pop.textContent())
      && await p.evaluate(() => JSON.stringify([[...window.bento.store.selection], window.bento.store.undoDepth, window.bento.store.page.shapes])) === was,
      'the tool: a click on the paper opens a new comment there and remembers the name; the canvas never sees the click (selection, drawing and undo as they were)')
    await pop.locator('textarea').fill('Something missing here?')
    await p.keyboard.press('Control+Enter')
    await frames(p)
    th = await threads()
    const pt = th.find((x) => x.root.text === 'Something missing here?')?.root
    ok(!!pt && !pt.el && near(pt.x, 700, 1) && near(pt.y, 500, 1), `pinned to the page point (${JSON.stringify(pt)})`)
    atCorner(await pinBox(p, pt?.id), spot, 'at a point')

    // the shape is deleted: its thread stays where the shape last was
    await p.keyboard.press('Escape')
    const before = await pinBox(p, id)
    await p.evaluate(() => { window.bento.select(['s1']); window.bento.canvas.deleteSelection() })
    await frames(p)
    const after = await pinBox(p, id)
    ok(!!after && near(after.left, before.left) && near(after.bottom, before.bottom) && (await threads()).some((x) => x.root.id === id && x.root.el === 's1'),
      `deleting the shape leaves its thread where the shape last was (${JSON.stringify([before, after])})`)

    // culled: only pins the camera can see are in the DOM
    await p.evaluate(() => window.bento.canvas.setCamera({ x: 50000, y: 50000, z: 1 }))
    await frames(p)
    ok(await pins(p) === 0, 'panned far away, no pin is in the DOM')
    await panel.locator('.d-crow').first().click()
    await frames(p)
    const jumped = await pinBox(p, id)
    const vp = await p.evaluate(() => { const r = window.bento.canvas.root.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } })
    ok(!!jumped && jumped.left > vp.l && jumped.left < vp.r && jumped.bottom > vp.t && jumped.bottom < vp.b && await pop.count() === 1, 'a row in the panel brings its pin into view and opens the thread')
    await p.keyboard.press('Escape')

    // not the drawing: the export and the still have none of it
    const svg = await p.evaluate(() => window.bento.exportSvg())
    const html = await p.evaluate(() => window.bento.file())
    const outsideDoc = html.replace(/<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/, '')
    ok(!svg.includes('right box') && !svg.includes('Reviewer') && !outsideDoc.includes('right box') && !outsideDoc.includes('Something missing'),
      'no comment is in the SVG export, or anywhere in the saved file but the drawing\'s own data')
    // and a talk shows none (body.dp-on is the present mode's)
    await p.evaluate(() => document.body.classList.add('dp-on'))
    ok(await pinBox(p, id) === null, 'in present mode no pin is shown')
    await p.evaluate(() => document.body.classList.remove('dp-on'))

    // saved and opened again: the same threads, and their pins
    const file = join(dir, 'comments.bento.html')
    writeFileSync(file, html)
    const q = await fresh(pathToFileURL(file).href)
    const want = JSON.stringify(await threads())
    await q.p.evaluate(() => window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }))
    await frames(q.p)
    ok(await q.p.evaluate(() => JSON.stringify(window.bento.threads())) === want && await pins(q.p) === 2, `saved and opened again: every thread, reply and state, and both pins (${await pins(q.p)})`)
    await q.ctx.close()

    // a label being written keeps its keys: Shift+C is a capital C, and Alt+Shift+C opens no comment
    await p.evaluate(() => window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }))
    await p.evaluate(() => window.bento.select(['s2']))
    await frames(p)
    await p.locator('.d-canvas').focus()
    await p.keyboard.press('Enter')
    await frames(p)
    await p.keyboard.press('Alt+Shift+C')
    await p.keyboard.press('Shift+C')
    await p.keyboard.type('at')
    const typed = await p.evaluate(() => [document.activeElement?.className, document.querySelectorAll('.d-cpop').length])
    await p.keyboard.press('Escape')
    await frames(p)
    ok(typed[0] === 'd-edit' && typed[1] === 0 && (await item(p, 's2'))?.text === 'Cat',
      `while a label is being written, Alt+Shift+C opens no comment and Shift+C types a C (${JSON.stringify([typed, (await item(p, 's2'))?.text])})`)

    // Escape puts the popover away, never the words; the canvas closes it too
    await p.evaluate(() => window.bento.select(['s2']))
    await frames(p)
    await p.locator('.d-canvas').focus()
    await p.keyboard.press('Alt+Shift+C')
    await frames(p)
    await pop.locator('textarea').fill('half a thought')
    await p.keyboard.press('Escape')
    await frames(p)
    const away = await pop.count()
    await p.locator('.d-canvas').focus()
    await p.keyboard.press('Alt+Shift+C')
    await frames(p)
    const back = await pop.locator('textarea').inputValue()
    await p.locator('.d-canvas').focus()
    await p.keyboard.press('Escape')
    await frames(p)
    const fromCanvas = await pop.count()
    await p.keyboard.press('Alt+Shift+C')
    await frames(p)
    await pop.getByRole('button', { name: 'Cancel', exact: true }).click()
    await p.locator('.d-canvas').focus()
    await p.keyboard.press('Alt+Shift+C')
    await frames(p)
    const dropped = await pop.locator('textarea').inputValue()
    await p.keyboard.press('Escape')
    await frames(p)
    ok(away === 0 && back === 'half a thought' && fromCanvas === 0 && dropped === '',
      `Escape closes a comment from inside it or from the canvas and keeps what was typed; Cancel drops it (${JSON.stringify([away, back, fromCanvas, dropped])})`)

    // a comment on s2, then Escape in the middle of dragging s2: the pin goes back with it
    await p.evaluate(() => window.bento.select(['s2']))
    await frames(p)
    await p.locator('.d-canvas').focus()
    await p.keyboard.press('Alt+Shift+C')
    await frames(p)
    await pop.locator('textarea').fill('On the other box')
    await p.keyboard.press('Control+Enter')
    await frames(p)
    const s2t = (await threads()).find((x) => x.root.el === 's2')?.root.id
    await p.keyboard.press('Escape')
    await frames(p)
    const m2 = await midOf(p, 's2')
    await p.mouse.move(m2.x, m2.y)
    await p.mouse.down()
    // 72 px, not 150: beside the Format and Comments panels the canvas ends at 876 px
    for (let i = 1; i <= 6; i++) await p.mouse.move(m2.x + 12 * i, m2.y + 15 * i)
    await frames(p)
    const dragged = await pinBox(p, s2t)
    await p.keyboard.press('Escape')
    await p.mouse.up()
    await frames(p)
    const s2now = await item(p, 's2')
    ok(!!dragged && !near(dragged.left, (await toClient(p, { x: 760, y: 150 })).x + 4, 20) && s2now.x === 600 && s2now.y === 150,
      `the pin rode with the drag (${JSON.stringify(dragged)})`)
    atCorner(await pinBox(p, s2t), await toClient(p, { x: 760, y: 150 }), 'Escape put the drag back, and the pin with the shape')

    // a connector glued at both ends stores no point: its thread, once the
    // connector is deleted, stays where the connector was, never at 0,0
    await p.evaluate(() => window.bento.store.change(() => {
      window.bento.store.page.shapes.push({ id: 's3', kind: 'process', x: 600, y: 450, w: 160, h: 80 }, { id: 'g1', kind: 'edge', from: { el: 's2' }, to: { el: 's3' } })
    }))
    await p.evaluate(() => window.bento.select(['g1']))
    await frames(p)
    await p.locator('.d-canvas').focus()
    await p.keyboard.press('Alt+Shift+C')
    await frames(p)
    await pop.locator('textarea').fill('About the line')
    await p.keyboard.press('Control+Enter')
    await frames(p)
    await p.keyboard.press('Escape')
    const gt = (await threads()).find((x) => x.root.el === 'g1')?.root
    const label = await p.evaluate(() => window.bento.canvas.routeOf(window.bento.store.page.shapes.find((x) => x.id === 'g1')).label)
    const onLine = await pinBox(p, gt?.id)
    atCorner(onLine, await toClient(p, label), 'on a connector, at its label point')
    ok(!!gt && near(gt.x, label.x, 1) && near(gt.y, label.y, 1), `the connector's thread is written at its label point, not 0,0 (${JSON.stringify(gt)})`)
    await p.evaluate(() => { window.bento.select(['g1']); window.bento.canvas.deleteSelection() })
    await frames(p)
    const offLine = await pinBox(p, gt?.id)
    ok(!!offLine && near(offLine.left, onLine.left, 2) && near(offLine.bottom, onLine.bottom, 2),
      `deleting the connector leaves its thread where it was (${JSON.stringify([onLine, offLine])})`)

    // hostile: from a file, words are words
    const EVIL = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script> see https://example.com or javascript:alert(1)'
    const WHO = '<b onmouseover="window.__pwned=3">Mallory</b>'
    const hostile = { ...review, docId: '1b7e3c55-2f6a-4d08-8c9e-5a1d3f7b2c64', comments: {
      h1: { id: 'h1', page: 'p1', el: 's2', x: 0, y: 0, author: WHO, at: '"><img src=x onerror=alert(1)>', text: EVIL },
      h2: { id: 'h2', parent: 'h1', author: WHO, at: '2026-12-01T00:00:00Z', text: EVIL },
    } }
    await p.evaluate((j) => window.bento.loadDoc(j), JSON.stringify(hostile))
    await frames(p)
    await p.evaluate(() => window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }))
    await frames(p)
    await p.locator('.d-pin[data-id="h1"]').click()
    await frames(p)
    const seen = await p.evaluate(() => {
      const scope = [...document.querySelectorAll('.d-cpop, .d-cpanel, .d-pins')]
      const bad = scope.flatMap((n) => [...n.querySelectorAll('img, script, a, iframe, [onerror], [onmouseover]')]).length
      const words = [...document.querySelectorAll('.d-cpop .d-cwords')].map((n) => n.textContent)
      const names = [...document.querySelectorAll('.d-cpop .d-cmeta b')].map((n) => n.textContent)
      const row = document.querySelector('.d-cpanel .d-cexcerpt')?.textContent
      return { bad, words, names, row, pwned: window.__pwned ?? null, label: document.querySelector('.d-pin[data-id="h1"]').getAttribute('aria-label') }
    })
    ok(seen.bad === 0 && seen.pwned === null && seen.words.length === 2 && seen.words.every((w) => w === EVIL) && seen.names.every((n) => n === WHO) && seen.row === EVIL,
      `hostile text and names are shown as the characters they are, with no element, link or handler made of them (${JSON.stringify(seen).slice(0, 300)})`)
    ok(seen.label.includes('<img src=x'), 'and the pin\'s name is the same characters')
    await p.keyboard.press('Escape')

    // a reading copy shows the threads and offers nothing to change
    const reading = { ...hostile, docId: '9a3c1e70-6b2d-4f15-a8e9-3d7c5b0f1e42', readonly: true }
    const rfile = join(dir, 'comments-ro.bento.html')
    writeFileSync(rfile, readFileSync(fileURLToPath(SHELL_URL), 'utf8').replace(/(<script type="application\/bento\+json" id="bento-doc">)[\s\S]*?(<\/script>)/, (_, a, b) => a + JSON.stringify(reading).replace(/</g, '\\u003c') + b))
    const r = await fresh(pathToFileURL(rfile).href)
    await r.p.evaluate(() => window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }))
    await frames(r.p)
    await r.p.locator('.d-pin[data-id="h1"]').click()
    await frames(r.p)
    ok(await r.p.locator('.d-cpop .d-centry').count() === 2 && await r.p.locator('.d-cpop textarea, .d-cpop .d-cresolve, .d-cpop .d-cdel').count() === 0
      && await r.p.locator('.d-bar').getByRole('button', { name: 'Comment (Alt+Shift+C)' }).count() === 0, 'a reading copy shows the thread, with no reply, resolve or delete, and no comment tool')
    ok([...requests, ...q.requests, ...r.requests].length === 0 && [...errors, ...q.errors, ...r.errors].length === 0, `no request and no page error (${JSON.stringify([requests, errors, q.errors, r.errors])})`)
    await r.ctx.close()
    await ctx.close()
  }

  // ─────────────────────────────────────────────────── AH. draw.io export
  if (section('AH. draw.io export')) {
    const { ctx, p, requests, errors } = await fresh()
    const HOSTILE = '<img src=x onerror="window.__pwned=1"> & "q" ]]> \'a\''
    await p.evaluate((h) => {
      const b = window.bento
      const a = b.add('sticky', 900, 700, h)
      const c = b.add('umlclass', 1200, 700, 'Line one\nLine two')
      b.connect({ el: a, side: 'right' }, { el: c, side: 'left' }, { text: 'uses' })
      b.store.change(() => { b.store.doc.pages.push({ id: 'p-ah', name: 'Second <page>', shapes: [{ id: 't1', kind: 'text', x: 0, y: 0, w: 200, h: 40, text: 'On page two' }] }) })
    }, HOSTILE)
    await frames(p)
    const before = await p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc.pages)))
    const labels = before.flatMap((pg) => pg.shapes.map((s) => s.text).filter(Boolean))
    const imgs0 = await p.evaluate(() => document.querySelectorAll('img').length)
    await p.getByRole('button', { name: 'More', exact: true }).click()
    const offered = await p.locator('.bkm-item', { hasText: 'Export for draw.io' }).count() === 1
    ok(offered, 'the More menu offers "Export for draw.io"')
    if (offered) {
      const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('.bkm-item', { hasText: 'Export for draw.io' }).click()])
      const path = join(dir, 'ah.drawio')
      await dl.saveAs(path)
      const text = readFileSync(path, 'utf8')
      ok(/\.drawio$/.test(dl.suggestedFilename()), `the download is a .drawio file (${dl.suggestedFilename()})`)
      const read = await p.evaluate((x) => {
        const d = new DOMParser().parseFromString(x, 'application/xml')
        const err = d.getElementsByTagName('parsererror').length
        const cells = [...d.getElementsByTagName('mxCell')]
        return {
          err, root: d.documentElement.nodeName, diagrams: [...d.getElementsByTagName('diagram')].map((n) => n.getAttribute('name')),
          values: cells.map((c) => c.getAttribute('value')).filter(Boolean),
          html: cells.filter((c) => c.getAttribute('style')).map((c) => /(?:^|;)html=0;/.test(c.getAttribute('style'))),
          tags: [...d.getElementsByTagName('*')].map((n) => n.nodeName).filter((t) => !['mxfile', 'diagram', 'mxGraphModel', 'root', 'mxCell', 'mxGeometry', 'mxPoint', 'Array'].includes(t)),
          glued: cells.filter((c) => c.getAttribute('edge') === '1' && c.getAttribute('source') && c.getAttribute('target')).length,
          same: x === window.bento.exportDrawio(),
        }
      }, text)
      ok(read.err === 0 && read.root === 'mxfile' && read.tags.length === 0, `this browser's strict XML parser reads it, and it holds only draw.io's own elements (${read.err} errors, extra ${JSON.stringify(read.tags)})`)
      ok(JSON.stringify(read.diagrams) === JSON.stringify(before.map((pg) => pg.name)), `a diagram per page, by name (${JSON.stringify(read.diagrams)})`)
      const missing = labels.filter((l) => !read.values.includes(l))
      ok(!missing.length && read.values.includes(HOSTILE), `every label of the drawing is in it as text, the hostile one included (missing ${JSON.stringify(missing)})`)
      ok(read.html.length > 0 && read.html.every(Boolean), 'every cell is html=0: draw.io never reads a label as markup')
      ok(read.glued >= before[0].shapes.filter((s) => s.kind === 'edge' && s.from.el && s.to.el).length, `glued connectors name their shapes (${read.glued})`)
      ok(read.same, 'the file is what bento.exportDrawio() gives')

      // and back in, through the menu
      await p.getByRole('button', { name: 'More', exact: true }).click()
      const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.locator('.bkm-item', { hasText: 'Import from draw.io…' }).click()])
      await chooser.setFiles(path)
      await p.waitForFunction((n) => window.bento.doc.pages.length === n, before.length * 2, { timeout: 10000 })
      await frames(p)
      const after = await p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc.pages)))
      const strip = (pg) => pg.shapes.map((s) => [s.kind, s.text ?? '', s.kind === 'edge' ? [pg.shapes.findIndex((x) => x.id === s.from.el), pg.shapes.findIndex((x) => x.id === s.to.el), s.from.side ?? '', s.to.side ?? ''] : [s.x, s.y, s.w, s.h]])
      const again = after.slice(before.length)
      ok(again.length === before.length && again.every((pg, i) => isDeepStrictEqual(strip(pg), strip(before[i]))),
        'imported back, it adds the same pages: kinds, labels, boxes and glue')
      ok(isDeepStrictEqual(after.slice(0, before.length), before), 'and leaves the pages that were there alone')
      await p.evaluate(() => { document.querySelector('.bkd-card button')?.click(); window.bento.canvas.root.focus() })
      await p.keyboard.press('ControlOrMeta+z')
      await frames(p)
      ok(isDeepStrictEqual(await p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc.pages))), before), 'one undo takes the import back')
      const late = await p.evaluate(() => ({ pwned: window.__pwned ?? null, imgs: document.querySelectorAll('img').length }))
      ok(late.pwned === null && late.imgs === imgs0 && requests.length === 0 && errors.length === 0,
        `nothing ran, became an element, or was asked for (${JSON.stringify([late, requests, errors])})`)
    }
    await ctx.close()
  }

  // ──────────────────────────────────────────────────── AI. Visio import
  if (section('AI. Visio import')) {
    const { ctx, p, requests, errors } = await fresh()
    const pages = () => p.evaluate(() => JSON.parse(JSON.stringify(window.bento.doc.pages)))
    const before = await pages()
    const docId = await p.evaluate(() => window.bento.doc.docId)
    await p.getByRole('button', { name: 'More', exact: true }).click()
    const offered = await p.locator('.bkm-item', { hasText: 'Import from Visio…' }).count() === 1
    ok(offered, 'the More menu offers "Import from Visio…"')
    if (offered) {
      const choose = async (name, buffer, open = true) => {
        if (open) await p.getByRole('button', { name: 'More', exact: true }).click()
        const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.locator('.bkm-item', { hasText: 'Import from Visio…' }).click()])
        await chooser.setFiles({ name, mimeType: 'application/vnd.ms-visio.drawing', buffer })
      }
      await choose('flow.vsdx', flowchart(), false)
      await p.waitForSelector('.bkd-card .d-lost')
      await frames(p)
      const after = await pages()
      const got = await p.evaluate(() => {
        const page = window.bento.store.page
        const ids = new Set(page.shapes.map((s) => s.id))
        return {
          name: page.name, kinds: page.shapes.map((s) => s.kind), texts: page.shapes.map((s) => s.text).filter(Boolean),
          glued: page.shapes.filter((s) => s.kind === 'edge' && ids.has(s.from.el) && ids.has(s.to.el)).length,
          mounted: document.querySelectorAll('.d-world .d-item').length,
          title: document.querySelector('.bkd-card h2, .bkd-card [class*=title]')?.textContent ?? '',
          lost: [...document.querySelectorAll('.d-lost li')].map((n) => n.textContent),
          take: page.shapes.find((s) => s.text === 'Take order')?.id,
        }
      })
      ok(after.length === before.length + 2 && isDeepStrictEqual(after.slice(0, before.length), before) && await p.evaluate(() => window.bento.doc.docId) === docId,
        `the import adds its two pages and leaves the pages that were there, and the docId, alone (${after.length} pages)`)
      ok(got.name === 'Order flow' && JSON.stringify(got.kinds) === JSON.stringify(['process', 'decision', 'process', 'rect', 'edge', 'edge']) && got.mounted === 6,
        `its first page is open with every item drawn, kinds from the masters (${JSON.stringify(got.kinds)}; ${got.mounted} drawn)`)
      ok(got.texts.includes('Ship <now> & bill') && got.glued === 2, `words are text and both connectors are glued (${JSON.stringify(got.texts)}, ${got.glued} glued)`)
      const r = await rectOf(p, got.take)
      ok(r && near(r.w / r.h, 2, 0.05), `a 1.5 × 0.75 in process is drawn twice as wide as it is tall (${r && (r.w / r.h).toFixed(3)})`)
      ok(/Visio/.test(got.title) && got.lost.some((x) => /picture/.test(x)) && got.lost.some((x) => /theme/.test(x)), `what was lost is listed, under the Visio title (${JSON.stringify([got.title, got.lost])})`)
      // the list opens after the file is read, when the menu is gone: Escape
      // closes it and leaves the keyboard on the canvas, not on the page body
      await p.keyboard.press('Escape')
      await p.waitForFunction(() => !document.querySelector('.bkd-card'), null, { timeout: 5000 })
      await frames(p)
      ok(await p.evaluate(() => document.activeElement === window.bento.canvas.root), `closing the list returns the keyboard to the canvas (${await p.evaluate(() => document.activeElement?.tagName)})`)
      await p.keyboard.press('ControlOrMeta+z')
      await frames(p)
      ok(isDeepStrictEqual(await pages(), before), 'one undo takes the whole import back')

      // a master and a page named with markup: listed and drawn as text
      const IMG = '<img src=x onerror="window.__pwned=1">'
      const imgs0 = await p.evaluate(() => document.querySelectorAll('img').length)
      await choose('hostile.vsdx', vsdx({
        masters: [{ id: '9', nameU: `Widget ${IMG}`, shapes: shape({ id: '5' }) }],
        pages: [{ name: `Page ${IMG}`, shapes: shape({ id: '1', master: '9', text: `${IMG.replace(/</g, '&lt;').replace(/"/g, '&quot;')}` }) }],
      }))
      await p.waitForSelector('.bkd-card .d-lost')
      await frames(p)
      const h = await p.evaluate(() => ({
        lost: [...document.querySelectorAll('.d-lost li')].map((n) => n.textContent), name: window.bento.store.page.name,
        text: window.bento.store.page.shapes[0]?.text, imgs: document.querySelectorAll('img').length, pwned: window.__pwned ?? null,
      }))
      ok(h.lost.some((x) => x.includes(`Widget ${IMG}`)) && h.name === `Page ${IMG}` && h.text === IMG && h.imgs === imgs0 && h.pwned === null,
        `a hostile master name, page name and label are text: no element, nothing ran (${JSON.stringify(h)})`)
      await p.locator('.bkd-card button', { hasText: 'Done' }).click()
      await p.evaluate(() => window.bento.canvas.root.focus())
      await p.keyboard.press('ControlOrMeta+z')
      await frames(p)

      const refused = async (name, buffer, words) => {
        await p.waitForFunction((w) => !document.body.innerText.includes(w), words, { timeout: 15000 })
        await choose(name, buffer)
        const said = await p.waitForFunction((w) => document.body.innerText.includes(w), words, { timeout: 10000 }).then(() => true, () => false)
        return said && isDeepStrictEqual(await pages(), before)
      }
      const good = flowchart()
      ok(await refused('cut.vsdx', good.subarray(0, good.length - 30), 'damaged'), 'a damaged file is refused, in words, and changes nothing')
      ok(await refused('old.vsd', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]), 'before 2013'), 'an old binary .vsd is refused with what to do about it, and changes nothing')
    }
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ─────────────────────────────────────────────────── AJ. the shape library
  if (section('AJ. shape library')) {
    const { ctx, p, requests, errors } = await fresh()
    const HOSTILE = '<img src=x onerror="window.__pwned=1">Approve & pay'
    const lib = (scope) => p.evaluate((s) => window.bento.library.entries(s), scope)
    const state = () => p.evaluate(() => ({
      items: window.bento.store.page.shapes.length, depth: window.bento.store.undoDepth,
      sel: [...window.bento.store.selection], focus: document.activeElement === window.bento.canvas.root,
      open: window.bento.library.isOpen,
    }))
    /** The inserted items' union on screen, measured from their rendered nodes. */
    const screenBox = (ids) => p.evaluate((ids) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (const n of document.querySelectorAll('.d-world .d-item')) {
        if (!ids.includes(n.dataset.id)) continue
        const it = window.bento.store.page.shapes.find((s) => s.id === n.dataset.id)
        if (it.kind === 'edge') continue
        const r = n.getBoundingClientRect()
        x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom)
      }
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 }
    }, ids)

    // save a selection: the keyboard opens the dialog, the name is typed, the shelf chosen
    await p.evaluate(() => { window.bento.canvas.root.focus(); window.bento.select(['stock', 'pay']) })
    await frames(p)
    await p.keyboard.press('Alt+Shift+L')
    const asked = await p.waitForSelector('.bkd-card', { timeout: 3000 }).then(() => true, () => false)
    const offered = asked && await p.evaluate(() => document.querySelector('.bkd-card input[type="text"]')?.value)
    ok(asked && offered === 'In stock?', `Alt+Shift+L asks for a name, offering the first words on it (${JSON.stringify(offered)})`)
    // without a library there is nothing more to drive: the row above is red, and the rest is not run
    if (asked) try {
    await p.fill('.bkd-card input[type="text"]', HOSTILE)
    await p.check('.bkd-card input[value="doc"]')
    await p.click('.bkd-card .d-primary')
    await frames(p)
    const s0 = await state()
    const docLib = await lib('doc')
    const kept = docLib[0]?.[1]
    ok(docLib.length === 1 && kept.name === HOSTILE && kept.items.length === 3, `it is in this drawing's library, with the connector between them (${JSON.stringify(kept?.items.map((i) => i.kind))})`)
    const e3 = kept?.items.find((i) => i.kind === 'edge')
    ok(e3?.from.el === 'stock' && e3?.to.el === 'pay', 'the connector in it is glued to the two shapes in it')
    ok(s0.open && s0.focus && !(await p.$('.bkd-card')), 'the dialog closed, the panel shows the shelf and the keyboard is back on the canvas')
    const tile = await p.evaluate(() => {
      const t = document.querySelector('.d-lib-tile')
      const img = t?.querySelector('img')
      return t && {
        n: document.querySelectorAll('.d-lib-tile').length, imgs: document.querySelectorAll('.d-lib img').length,
        src: img.src.slice(0, 30), w: img.naturalWidth, rendered: img.getBoundingClientRect().width,
        name: t.querySelector('.d-lib-name').value, label: t.querySelector('.d-lib-pic').getAttribute('aria-label'),
        tab: document.querySelector('.d-lib-tab.on')?.textContent,
      }
    })
    ok(tile?.n === 1 && tile.src.startsWith('data:image/svg+xml') && tile.w > 0 && tile.rendered > 40, `it appears with a drawn thumbnail (${JSON.stringify(tile)})`)
    ok(tile?.name === HOSTILE && tile.label.includes(HOSTILE) && tile.imgs === 1 && await p.evaluate(() => window.__pwned === undefined),
      'a name made of markup is shown as its characters: no element is made of it and nothing runs')

    // insert by click: in a free spot in view, clear of the panel, one undo step, selected
    const before = await state()
    await p.click('.d-lib-pic')
    await frames(p)
    const after = await state()
    const made = after.sel
    const page = await items(p)
    const fresh3 = page.filter((s) => made.includes(s.id))
    const ne = fresh3.find((s) => s.kind === 'edge')
    ok(after.items === before.items + 3 && made.length === 3 && !made.some((id) => ['stock', 'pay', 'e3'].includes(id)), `a click inserts copies with fresh ids, selected (${JSON.stringify(made)})`)
    ok(ne && made.includes(ne.from.el) && made.includes(ne.to.el), `their connector is glued to the copies (${JSON.stringify([ne?.from.el, ne?.to.el])})`)
    ok(after.depth === before.depth + 1, `one undo step (${before.depth} → ${after.depth})`)
    const sb = await screenBox(made)
    const geo = await p.evaluate(() => ({ c: window.bento.canvas.root.getBoundingClientRect().toJSON(), lib: document.querySelector('.d-lib').getBoundingClientRect().toJSON() }))
    ok(sb.x >= geo.c.left && sb.y >= geo.c.top && sb.x + sb.w <= geo.lib.left && sb.y + sb.h <= geo.c.bottom, `in view and clear of the panel (${JSON.stringify(sb)})`)
    const others = page.filter((s) => s.kind !== 'edge' && s.kind !== 'frame' && !made.includes(s.id))
    const overlaps = others.filter((o) => fresh3.some((n) => n.kind !== 'edge' && n.x < o.x + o.w && o.x < n.x + n.w && n.y < o.y + o.h && o.y < n.y + n.h)).map((o) => o.id)
    ok(overlaps.length === 0, `on a free spot: it covers no shape (${JSON.stringify(overlaps)})`)
    ok(after.focus, 'the keyboard is on the canvas, so the arrows move what came in')
    await p.keyboard.press('Control+z')
    await frames(p)
    const undone = await state()
    ok(undone.items === before.items && !(await items(p)).some((s) => made.includes(s.id)), 'one Undo takes all of it away')

    // insert by dragging the tile onto the canvas: centred where it is dropped
    const target = { x: 260, y: 140 }
    const c = await p.evaluate(() => window.bento.canvas.root.getBoundingClientRect().toJSON())
    const d0 = await state()
    await p.dragAndDrop('.d-lib-pic', '.d-canvas', { targetPosition: target })
    await frames(p)
    const d1 = await state()
    const dropped = await screenBox(d1.sel)
    const z = await p.evaluate(() => window.bento.canvas.cam.z)
    ok(d1.items === d0.items + 3 && d1.depth === d0.depth + 1, `a drag onto the canvas inserts it, one undo step (${d0.items} → ${d1.items})`)
    ok(near(dropped.cx, c.left + target.x, 8 * z + 2) && near(dropped.cy, c.top + target.y, 8 * z + 2),
      `centred where it was dropped, to the grid (${dropped.cx.toFixed(1)},${dropped.cy.toFixed(1)} vs ${c.left + target.x},${c.top + target.y})`)

    // the drawing's library is in the file, and comes back with it
    const file = join(dir, 'library.bento.html')
    const html = await p.evaluate(() => window.bento.file())
    writeFileSync(file, html)
    ok(gate(file).code === 0, 'the saved file passes the splice gate')
    const block = JSON.parse(blockOf(html).replace(/\\u003c/g, '<'))
    ok(Object.values(block.library ?? {}).some((e) => e.name === HOSTILE), 'the saved file holds the drawing\'s library')
    const r = await fresh(pathToFileURL(file).href)
    const reopened = await r.p.evaluate(() => window.bento.library.entries('doc'))
    await r.p.keyboard.press('Alt+l')
    await frames(r.p)
    const shown = await r.p.evaluate(() => [window.bento.library.isOpen, document.querySelectorAll('.d-lib-tile').length, document.querySelector('.d-lib-name')?.value])
    ok(reopened.length === 1 && reopened[0][1].name === HOSTILE && shown[0] && shown[2] === HOSTILE,
      `reopened, the drawing's library is there and Alt+L shows it (${JSON.stringify(shown)})`)
    await r.ctx.close()

    // My library: one action moves it out of the file; a reload keeps it; the file does not have it
    await p.evaluate(() => { document.querySelector('.d-lib-tab:not(.on)') && null })
    await p.click('.d-lib-tile .d-lib-acts .d-btn')
    await frames(p)
    const mine0 = await lib('mine')
    ok((await lib('doc')).length === 0 && mine0.length === 1 && mine0[0][1].name === HOSTILE, 'one action moves it to My library')
    const html2 = await p.evaluate(() => window.bento.file())
    const block2 = JSON.parse(blockOf(html2).replace(/\\u003c/g, '<'))
    ok(!('library' in block2) && !html2.includes('Approve &') && !html2.includes('Approve \\u0026'), 'a file saved now has no library: My library is never written into it')
    await p.evaluate(() => window.bento.store.setDirty(false))
    await p.reload()
    await p.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
    await frames(p)
    const mine1 = await lib('mine')
    ok(mine1.length === 1 && mine1[0][1].name === HOSTILE && JSON.stringify(mine1[0][1].items) === JSON.stringify(mine0[0][1].items), 'My library survives a reload')
    ok(!('library' in await p.evaluate(() => window.bento.doc)), 'and the drawing has no library of its own')

    // it opens on the keyboard, finds by name, and Escape gives the canvas back
    await p.evaluate(() => window.bento.canvas.root.focus())
    await p.keyboard.press('Alt+l')
    await frames(p)
    const opened = await p.evaluate(() => [window.bento.library.isOpen, document.activeElement?.classList.contains('d-lib-find')])
    await p.keyboard.type('zzz')
    await frames(p)
    const none = await p.evaluate(() => [document.querySelectorAll('.d-lib-tile').length, document.querySelector('.d-lib-empty').textContent])
    await p.fill('.d-lib-find', 'approve')
    await frames(p)
    const found = await p.evaluate(() => document.querySelectorAll('.d-lib-tile').length)
    await p.keyboard.press('Escape') // clears the search
    await p.keyboard.press('Escape') // closes
    await frames(p)
    const closed = await state()
    ok(opened[0] && opened[1] && none[0] === 0 && /Nothing matches/.test(none[1]) && found === 1, `Alt+L opens it on the search, which finds by name (${JSON.stringify([opened, none, found])})`)
    ok(!closed.open && closed.focus, 'Escape closes it and the keyboard is back on the canvas')

    // delete, and take it back
    await p.keyboard.press('Alt+l')
    await frames(p)
    await p.click('.d-lib-tile .d-lib-acts .d-btn:last-child')
    await frames(p)
    const gone = await lib('mine')
    await p.click('.d-lib-undo .d-btn')
    await frames(p)
    ok(gone.length === 0 && (await lib('mine')).length === 1, 'a deleted item can be taken back from the panel')

    // a rename keeps the keyboard: Tab goes on to the tile's next control and
    // Enter to its picture, never to nowhere (a repaint took the field away)
    await p.click('.d-lib-tile .d-lib-name')
    await p.keyboard.press('End')
    await p.keyboard.type(' 2')
    await p.keyboard.press('Tab')
    await frames(p)
    const tabbed = await p.evaluate(() => { const a = document.activeElement; return { inTile: !!a?.closest('.d-lib-tile'), name: a?.classList.contains('d-lib-name'), kept: window.bento.library.entries('mine')[0][1].name } })
    await p.click('.d-lib-tile .d-lib-name')
    await p.keyboard.press('End')
    await p.keyboard.type('3')
    await p.keyboard.press('Enter')
    await frames(p)
    const entered = await p.evaluate(() => ({ pic: document.activeElement?.classList.contains('d-lib-pic'), kept: window.bento.library.entries('mine')[0][1].name }))
    ok(tabbed.inTile && !tabbed.name && tabbed.kept === `${HOSTILE} 2`, `a rename is kept and Tab goes on to the tile's next control (${JSON.stringify(tabbed)})`)
    ok(entered.pic && entered.kept === `${HOSTILE} 23`, `Enter keeps a rename and leaves the keyboard on the tile's picture (${JSON.stringify(entered)})`)

    // a hostile library in a file: cleaned, drawn as text, no element, no request
    const evil = JSON.parse(await p.evaluate(() => window.bento.serialize()))
    evil.library = {
      __proto__x: 1,
      e1: { name: '<svg onload="window.__pwned=2">', items: [
        { id: 'a', kind: 'rect', x: 'NaN', y: 0, w: -1, h: 50, text: '<script>window.__pwned=3</script>', fill: 'url(https://evil.example/f.png)', stroke: '"/><image href="https://evil.example/i.png"/>' },
        { id: 'e', kind: 'edge', from: { el: 'a' }, to: { el: 'nowhere', x: 9, y: 9 } },
      ] },
      'bad key!': 'not an entry',
    }
    const efile = join(dir, 'evil-library.bento.html')
    writeFileSync(efile, html2.replace(blockOf(html2), () => `\n${JSON.stringify(evil).replace(/</g, '\\u003c')}\n`))
    const h = await fresh(pathToFileURL(efile).href)
    await h.p.keyboard.press('Alt+l')
    await frames(h.p)
    await h.p.evaluate(() => { const t = [...document.querySelectorAll('.d-lib-tab')][0]; t.click() })
    await frames(h.p)
    const ev = await h.p.evaluate(() => ({
      entries: window.bento.library.entries('doc'), tiles: document.querySelectorAll('.d-lib-tile').length,
      odd: document.querySelectorAll('.d-lib script, .d-lib svg[onload], .d-lib image').length, pwned: window.__pwned,
      loaded: [...document.querySelectorAll('.d-lib-tile img')].every((i) => i.complete && i.naturalWidth > 0),
    }))
    await h.p.click('.d-lib-pic')
    await frames(h.p)
    const ins = await h.p.evaluate(() => window.bento.store.page.shapes.filter((s) => window.bento.store.selection.has(s.id)))
    ok(ev.entries.length === 1 && ev.tiles === 1 && ev.odd === 0 && ev.pwned === undefined && ev.loaded,
      `a hostile library in a file is cleaned and drawn as text: no element, nothing runs (${JSON.stringify({ ...ev, entries: ev.entries.length })})`)
    const ir = ins.find((s) => s.kind === 'rect'), iedge = ins.find((s) => s.kind === 'edge')
    ok(ir && ir.x !== 'NaN' && ir.w > 0 && iedge && iedge.from.el === ir.id && iedge.to.el === undefined, `what it inserts is clean, its connector glued only inside it (${JSON.stringify(iedge)})`)
    ok(h.requests.length === 0 && h.errors.length === 0, `and the hostile file asks the network for nothing (${JSON.stringify(h.requests)})`)
    await h.ctx.close()
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()

    // a phone: the panel is a sheet, reached from More, and a tap inserts and gets out of the way
    {
      const pc = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
      await pc.route(/^https?:/, (r) => r.abort())
      const q = await pc.newPage()
      const perr = []
      q.on('pageerror', (e) => perr.push(e.message))
      await q.goto(SHELL_URL)
      await q.waitForFunction(() => window.bento?.doc, null, { timeout: 15000 })
      await frames(q)
      await q.evaluate(() => { window.bento.select(['pay']); window.bento.library.add('mine', 'Card step') })
      await q.tap('.d-bar .bkm:last-child .bkm-trigger')
      await frames(q)
      await q.locator('.bkm-item', { hasText: /^Library/ }).tap()
      await frames(q)
      const sheet = await q.evaluate(() => {
        const r = document.querySelector('.d-lib').getBoundingClientRect()
        const small = [...document.querySelectorAll('.d-lib button, .d-lib input')].filter((n) => n.offsetParent && (n.getBoundingClientRect().height < 44)).map((n) => n.className)
        return { l: r.left, r: r.right, b: r.bottom, t: r.top, vw: innerWidth, vh: innerHeight, scroll: document.documentElement.scrollWidth, small, tiles: document.querySelectorAll('.d-lib-tile').length }
      })
      ok(sheet.l === 0 && sheet.r === sheet.vw && Math.abs(sheet.b - sheet.vh) < 1 && sheet.t > sheet.vh * 0.25 && sheet.scroll <= sheet.vw && sheet.tiles === 1,
        `at 390 px it is a sheet from the bottom, nothing scrolls sideways (${JSON.stringify(sheet)})`)
      ok(sheet.small.length === 0, `what can be pressed in it is 44 px (${JSON.stringify(sheet.small)})`)
      const n0 = await q.evaluate(() => window.bento.store.page.shapes.length)
      await q.tap('.d-lib-pic')
      await frames(q)
      const tapped = await q.evaluate(() => [window.bento.store.page.shapes.length, window.bento.library.isOpen, document.activeElement === window.bento.canvas.root])
      ok(tapped[0] === n0 + 1 && !tapped[1] && tapped[2], `a tap inserts it and the sheet gets out of the way (${JSON.stringify(tapped)})`)
      ok(perr.length === 0, `no page error at 390 px (${JSON.stringify(perr)})`)
      await pc.close()
    }
    } catch (e) { ok(false, `section AJ stopped: ${e.message.split('\n')[0]}`) }
    if (!asked) await ctx.close()
  }

  // ─────────────────────────────────────── AK. workshop: votes, timer, clusters
  if (section('AK. workshop tools')) await (async () => {
    const { ctx, p, requests, errors } = await fresh()
    const ws = () => p.evaluate(() => {
      const w = window.bento.workshop
      return { voting: w.voting, dots: w.dots, tool: window.bento.canvas.tool.t, depth: window.bento.store.undoDepth, focus: document.activeElement === window.bento.canvas.root }
    })
    const votes = () => p.evaluate(() => Object.fromEntries(window.bento.store.page.shapes.filter((s) => s.votes).map((s) => [s.id, JSON.parse(JSON.stringify(s.votes))])))
    /** what each mounted note's badge says, and where it is drawn against its note */
    const badges = () => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.d-world .d-item')].flatMap((n) => {
      const texts = [...n.querySelectorAll('text')].filter((x) => x.getAttribute('font-weight') === '700')
      if (!texts.length) return []
      const box = n.getBoundingClientRect(), t = texts[0].getBoundingClientRect()
      return [[n.dataset.id, { text: texts[0].textContent, inTopRight: t.width > 4 && t.right <= box.right + 0.5 && t.left > box.left + box.width / 2 && t.top >= box.top && t.bottom < box.top + 40 }]]
    })))
    const click = async (id) => { const m = await midOf(p, id); await p.mouse.click(m.x, m.y); await frames(p) }

    // starting, by its key: a dialog that asks how many dots, and gives the canvas back
    await p.locator('.d-canvas').focus()
    await p.keyboard.press('Shift+D')
    await p.waitForSelector('.bkd-card', { timeout: 3000 }).catch(() => {})
    const asked = await p.evaluate(() => [document.querySelector('.bkd-title')?.textContent, document.activeElement?.getAttribute('type'), document.activeElement?.value])
    ok(asked[0] === 'Start a dot vote' && asked[1] === 'number' && asked[2] === '3', `Shift+D asks for the dots per person, three by default, in a focused field (${JSON.stringify(asked)})`)
    // a build without the workshop has nothing more to drive: said, not thrown
    if (!ok(await p.evaluate(() => !!window.bento.workshop), 'window.bento.workshop is there')) { await ctx.close(); return }
    await p.keyboard.press('Enter')
    await frames(p)
    const s0 = await ws()
    ok(s0.voting && s0.dots === 3 && s0.tool === 'vote' && s0.focus && await p.locator('.d-ws-vote').isVisible(),
      `Enter starts it: the vote tool, the bar shown, the canvas focused (${JSON.stringify(s0)})`)

    // three dots across two notes, by real clicks
    await click('n1'); await click('n1'); await click('n2')
    const me = await p.evaluate(() => window.bento.workshop.voter)
    const v1 = await votes()
    ok(isDeepStrictEqual(v1, { n1: { [me]: 2 }, n2: { [me]: 1 } }), `three clicks are three dots, stored per voter (${JSON.stringify(v1)})`)
    const b1 = await badges()
    ok(b1.n1?.text === '2' && b1.n2?.text === '1' && b1.n1.inTopRight && b1.n2.inTopRight && Object.keys(b1).length === 2,
      `each note shows its count, drawn in its top right corner (${JSON.stringify(b1)})`)
    const s1 = await ws()
    ok(s1.depth === s0.depth + 3 && s1.focus && await p.locator('.d-ws-left').textContent() === 'Dots left: 0 of 3', `each dot is one undo step and the bar counts down (${s1.depth - s0.depth}; ${await p.locator('.d-ws-left').textContent()})`)
    const sel1 = await p.evaluate(() => [...window.bento.store.selection])
    ok(sel1.length === 0 && await p.locator('.d-props').isHidden(), `a vote selects nothing, so no bar covers the board (${JSON.stringify(sel1)})`)

    // the fourth is refused, and says so
    await click('n3')
    const v2 = await votes()
    const told = await p.locator('.d-toast').textContent()
    ok(isDeepStrictEqual(v2, v1) && (await ws()).depth === s1.depth && /All your dots are placed \(3\)/.test(told) && await p.locator('.d-toast').isVisible(),
      `a fourth dot is refused with a message, and nothing changes (${JSON.stringify(told)})`)

    // Shift-click takes one back; the freed dot can go elsewhere
    await p.keyboard.down('Shift'); await click('n1'); await p.keyboard.up('Shift')
    await click('n3')
    // a colleague's votes, as a shared file brings them
    await p.evaluate(() => window.bento.store.change(() => { window.bento.store.page.shapes.find((s) => s.id === 'n3').votes.colleague = 2 }))
    await frames(p)
    const v3 = await votes()
    ok(isDeepStrictEqual(v3, { n1: { [me]: 1 }, n2: { [me]: 1 }, n3: { colleague: 2, [me]: 1 } }), `Shift-click took one back and it went to another note (${JSON.stringify(v3)})`)
    const b3 = await badges()
    ok(b3.n1?.text === '1' && b3.n3?.text === '3', `the badges follow (${JSON.stringify(b3)})`)

    // Escape ends it with the ranking: most first, a tie in reading order
    await p.keyboard.press('Escape')
    await p.waitForSelector('.bkd-card .d-ws-row', { timeout: 3000 })
    const rows = await p.evaluate(() => [...document.querySelectorAll('.bkd-card .d-ws-row')].map((r) => [r.querySelector('.d-ws-rankno').textContent, r.querySelector('.d-ws-words').textContent.slice(0, 12), r.querySelector('.d-ws-count').textContent]))
    const words = await p.evaluate(() => Object.fromEntries(['n1', 'n2', 'n3'].map((id) => [id, window.bento.store.page.shapes.find((s) => s.id === id).text.slice(0, 12)])))
    ok(isDeepStrictEqual(rows, [['1', words.n3, 'Dots: 3'], ['2', words.n1, 'Dots: 1'], ['2', words.n2, 'Dots: 1']]),
      `the results rank the notes, ties sharing a rank in reading order (${JSON.stringify(rows)})`)
    const s2 = await ws()
    ok(!s2.voting && s2.tool === 'select' && await p.locator('.d-ws-vote').isHidden(), `the vote is over: the select tool is back and the bar gone (${JSON.stringify(s2)})`)
    // choosing a row shows that note
    await p.locator('.bkd-card .d-ws-row').nth(2).click()
    await frames(p)
    const shown = await p.evaluate(() => [[...window.bento.store.selection], document.activeElement === window.bento.canvas.root, !!document.querySelector('.bkd-card')])
    ok(isDeepStrictEqual(shown, [['n2'], true, false]), `a row closes the results, selects its note and gives the canvas the focus (${JSON.stringify(shown)})`)

    // exports leave the votes out unless asked
    const inSvg = async () => [...(await p.evaluate(() => window.bento.exportSvg())).matchAll(/font-size="12" font-weight="700"[^>]*>(\d+)</g)].map((m) => m[1]).sort()
    const out0 = await inSvg()
    await p.getByRole('button', { name: 'More', exact: true }).click()
    await p.getByRole('menuitem', { name: 'Votes in SVG exports: left out' }).click()
    const out1 = await inSvg()
    ok(out0.length === 0 && isDeepStrictEqual(out1, ['1', '1', '3']), `an SVG export has no dots until the reader asks for them (${JSON.stringify([out0, out1])})`)

    // clearing is one undo step
    const before = await votes()
    const d0 = (await ws()).depth
    await p.getByRole('button', { name: 'More', exact: true }).click()
    await p.getByRole('menuitem', { name: 'Vote results…' }).click()
    await p.locator('.bkd-card').getByRole('button', { name: 'Clear votes' }).click()
    await frames(p)
    const cleared = [await votes(), (await ws()).depth, await badges(), await p.evaluate(() => document.activeElement === window.bento.canvas.root)]
    await p.keyboard.press('Control+z')
    await frames(p)
    const back = [await votes(), await badges()]
    ok(isDeepStrictEqual(cleared[0], {}) && cleared[1] === d0 + 1 && Object.keys(cleared[2]).length === 0 && cleared[3],
      `Clear votes removes every dot and badge in one undo step, and gives the canvas the focus (${JSON.stringify(cleared)})`)
    ok(isDeepStrictEqual(back[0], before) && back[1].n3?.text === '3', `one undo brings every vote back (${JSON.stringify(back)})`)

    // ── the timer, on a clock the rig drives
    // installed, then paused: from here time moves only when the rig says
    await p.clock.install()
    await p.clock.pauseAt(await p.evaluate(() => Date.now()) + 1000)
    await p.locator('.d-canvas').focus()
    await p.keyboard.press('Shift+T')
    await p.waitForSelector('.bkd-card .d-ws-preset', { timeout: 3000 })
    const presets = await p.locator('.bkd-card .d-ws-preset').allTextContents()
    // a custom time typed wrong is refused in words, typed right it starts
    await p.locator('.bkd-card input[type=text]').fill('2:75')
    await p.keyboard.press('Enter')
    const err = await p.locator('.bkd-card .d-err').textContent()
    await p.locator('.bkd-card input[type=text]').fill('1:30')
    await p.keyboard.press('Enter')
    const clockText = () => p.locator('.d-ws-clock').textContent()
    const t0 = [await clockText(), await p.evaluate(() => document.activeElement === window.bento.canvas.root)]
    ok(isDeepStrictEqual(presets, ['1 min', '3 min', '5 min', '10 min']) && /like 5 or 2:30/.test(err) && t0[0] === '1:30' && t0[1],
      `the timer offers 1, 3, 5 and 10 minutes, refuses "2:75", starts at 1:30 and gives the canvas the focus (${JSON.stringify([presets, err, t0])})`)
    await p.clock.runFor(31_000)
    const t1 = await clockText()
    await p.locator('.d-ws-timer').getByRole('button', { name: 'Pause the timer' }).click()
    await p.clock.runFor(20_000)
    const t2 = await clockText()
    await p.locator('.d-ws-timer').getByRole('button', { name: 'Resume the timer' }).click()
    ok(t1 === '0:59' && t2 === '0:59' && await p.locator('.d-ws-up').textContent() === '', `it counts down, and stands still while paused (${JSON.stringify([t1, t2])})`)
    const alarm = () => p.evaluate(() => [...document.querySelectorAll('[aria-live="assertive"]')].map((x) => x.textContent).join('|'))
    const a0 = await alarm()
    await p.clock.runFor(58_900)
    const t3 = [await clockText(), (await p.evaluate(() => window.bento.workshop.timer())).state]
    await p.clock.runFor(400)
    const done = await p.evaluate(() => ({ ...window.bento.workshop.timer(), cls: document.querySelector('.d-ws-timer').className, up: document.querySelector('.d-ws-up').textContent }))
    const a1 = await alarm()
    ok(t3[1] === 'running' && t3[0] === '0:01' && done.state === 'done' && done.text === '0:00' && /\bdone\b/.test(done.cls) && done.up === 'Time is up',
      `it ends on time, not before, and the pill says so (${JSON.stringify([t3, done])})`)
    ok(!a0.includes('Time is up') && a1.includes('Time is up') && done.chimes === 1, `the end is announced in an assertive live region and chimes once (${JSON.stringify([a0, a1, done.chimes])})`)
    await p.locator('.d-ws-timer').getByRole('button', { name: 'Dismiss the timer' }).click()
    ok(await p.locator('.d-ws-timer').isHidden() && await p.evaluate(() => document.activeElement === window.bento.canvas.root), 'dismissed, the pill goes and the canvas has the focus')
    const fileHasTimer = /timer|endsAt/i.test(await p.evaluate(() => window.bento.serialize()))
    ok(!fileHasTimer, 'the timer is not in the drawing')
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()

    // ── clustering by colour, from the menu
    const c = await fresh()
    await c.p.evaluate(() => {
      const d = JSON.parse(window.bento.serialize())
      const st = (id, x, y, fill) => ({ id, kind: 'sticky', x, y, w: 160, h: 160, text: id, ...(fill ? { fill } : {}) })
      d.pages = [{ id: 'p-1', name: 'Retro', shapes: [
        st('y1', 0, 0), st('b1', 120, 60, '#B5D8FF'), st('p1', 260, 10, '#FFC2D9'), st('y2', 60, 140), st('b2', 400, 100, '#B5D8FF'),
        st('y3', 300, 220), st('p2', 20, 300, '#FFC2D9'),
        { id: 'wall', kind: 'rect', x: 600, y: -40, w: 200, h: 120, text: 'in the way' },
      ] }]
      window.bento.loadDoc(JSON.stringify(d))
    })
    await frames(c.p); await frames(c.p)
    const cd0 = await c.p.evaluate(() => window.bento.store.undoDepth)
    const pos0 = await c.p.evaluate(() => JSON.stringify(window.bento.store.page.shapes))
    await c.p.getByRole('button', { name: 'More', exact: true }).click()
    await c.p.getByRole('menuitem', { name: 'Cluster sticky notes by colour…' }).click()
    await c.p.waitForSelector('.bkd-card', { timeout: 3000 })
    const said = await c.p.locator('.bkd-card .d-hint').textContent()
    await c.p.locator('.bkd-card').getByRole('button', { name: 'Cluster', exact: true }).click()
    await frames(c.p); await frames(c.p)
    const got = await c.p.evaluate(() => {
      const shapes = window.bento.store.page.shapes
      const rect = (id) => { const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id); const r = n?.getBoundingClientRect(); return r ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null }
      return {
        depth: window.bento.store.undoDepth,
        notes: Object.fromEntries(shapes.filter((s) => s.kind === 'sticky').map((s) => [s.id, rect(s.id)])),
        wall: rect('wall'),
        frames: shapes.filter((s) => s.kind === 'frame').map((s) => s.text),
        focus: document.activeElement === window.bento.canvas.root,
      }
    })
    const R = got.notes
    const allOn = Object.values(R).every(Boolean) && !!got.wall
    const hits = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b
    const ids = Object.keys(R)
    const overlaps = allOn ? ids.flatMap((a, i) => ids.slice(i + 1).filter((b) => hits(R[a], R[b])).map((b) => `${a}/${b}`)) : ['not all on screen']
    const span = (g) => ({ l: Math.min(...g.map((id) => R[id].l)), r: Math.max(...g.map((id) => R[id].r)) })
    const ys = allOn ? [span(['y1', 'y2', 'y3']), span(['b1', 'b2']), span(['p1', 'p2'])] : []
    ok(/All 7 sticky notes on this page will be grouped by colour: 3 group\(s\)/.test(said), `the dialog says what will happen (${JSON.stringify(said)})`)
    ok(allOn && overlaps.length === 0, `on screen no two notes overlap afterwards (${JSON.stringify(overlaps)})`)
    ok(allOn && ys[0].r < ys[1].l && ys[1].r < ys[2].l, `yellow, then blue, then pink, side by side (${JSON.stringify(ys.map((x) => [Math.round(x.l), Math.round(x.r)]))})`)
    ok(allOn && ids.every((id) => !hits(R[id], got.wall)), 'none lands on the shape that was in the way')
    ok(got.depth === cd0 + 1 && isDeepStrictEqual(got.frames, ['Yellow', 'Blue', 'Pink']) && got.focus, `one undo step, a frame per colour named after it, the canvas focused (${JSON.stringify([got.depth - cd0, got.frames, got.focus])})`)
    await c.p.keyboard.press('Control+z')
    await frames(c.p)
    ok(await c.p.evaluate(() => JSON.stringify(window.bento.store.page.shapes)) === pos0, 'one undo puts every note back and the frames away')
    ok(c.requests.length === 0 && c.errors.length === 0, `no request and no page error (${JSON.stringify([c.requests, c.errors])})`)
    await c.ctx.close()

    // ── gestures while voting, turned notes, and a file's foreign votes
    // A dot is a click: a drag that starts on a note pans, a pinch over notes
    // zooms, and neither casts a dot (a board full of notes must still move).
    // In Chromium, real touches through the browser's own input path.
    const g = await fresh()
    await g.p.evaluate(() => {
      const d = JSON.parse(window.bento.serialize())
      d.pages = [{ id: 'p-1', name: 'Board', shapes: [
        { id: 'big', kind: 'sticky', x: 0, y: 0, w: 900, h: 600, text: 'big' },
        // a colleague on a newer build: an id and a count this build does not count
        { id: 'far', kind: 'sticky', x: 1000, y: 0, w: 160, h: 160, text: 'far', votes: { 'future@id': 5, other: 40, keep: { n: 2 } } },
      ] }]
      window.bento.loadDoc(JSON.stringify(d))
      window.bento.canvas.fit()
      window.bento.workshop.startVote(3, false)
    })
    await frames(g.p); await frames(g.p)
    const gv = () => g.p.evaluate(() => JSON.stringify(window.bento.store.page.shapes.map((s) => s.votes ?? null)))
    const gcam = () => g.p.evaluate(() => ({ ...window.bento.canvas.cam }))
    const gd0 = await g.p.evaluate(() => window.bento.store.undoDepth)
    const v0 = await gv(), cam0 = await gcam()
    const bm = await midOf(g.p, 'big')
    await drag(g.p, bm, { x: bm.x + 120, y: bm.y + 80 })
    const cam1 = await gcam()
    ok(await gv() === v0 && await g.p.evaluate(() => window.bento.store.undoDepth) === gd0 && near(cam0.x - cam1.x, 120 / cam0.z, 2) && near(cam0.y - cam1.y, 80 / cam0.z, 2),
      `a drag that starts on a note pans the view and casts no dot (${JSON.stringify([cam0, cam1, await gv()])})`)
    const cdp = await g.ctx.newCDPSession(g.p)
    const tch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, id) => ({ x: q.x, y: q.y, id })) })
    const m2 = await midOf(g.p, 'big')
    await tch('touchStart', [{ x: m2.x - 40, y: m2.y }])
    await tch('touchStart', [{ x: m2.x - 40, y: m2.y }, { x: m2.x + 40, y: m2.y }])
    // the first finger holds still, so only the second finger tells this from a tap
    for (let i = 1; i <= 5; i++) await tch('touchMove', [{ x: m2.x - 40, y: m2.y }, { x: m2.x + 40 + i * 24, y: m2.y }])
    await tch('touchEnd', [])
    await frames(g.p)
    const cam2 = await gcam()
    ok(await gv() === v0 && await g.p.evaluate(() => window.bento.store.undoDepth) === gd0 && cam2.z > cam1.z * 1.3,
      `a pinch over a note zooms and casts no dot (zoom ${cam1.z.toFixed(2)} → ${cam2.z.toFixed(2)}; ${await gv()})`)
    await g.p.evaluate(() => window.bento.canvas.fit())
    await frames(g.p)
    const m3 = await midOf(g.p, 'big')
    await tch('touchStart', [m3]); await tch('touchEnd', [])
    await frames(g.p)
    const me2 = await g.p.evaluate(() => window.bento.workshop.voter)
    ok(await g.p.evaluate((me) => window.bento.store.page.shapes[0].votes?.[me] === 1, me2), `a tap on a note is a dot (${await gv()})`)
    // the colleague's entries this build cannot count are kept, byte for byte, through a vote, a take-back and a save
    const mf = await midOf(g.p, 'far')
    await g.p.mouse.click(mf.x, mf.y); await frames(g.p)
    const afterCast = await g.p.evaluate(() => JSON.stringify(window.bento.store.page.shapes[1].votes))
    ok(afterCast === JSON.stringify({ 'future@id': 5, keep: { n: 2 }, other: 40, [me2]: 1 }), `a dot on a note touches only your own entry; a newer build's entries are kept as they were (${afterCast})`)
    await g.p.keyboard.down('Shift'); await g.p.mouse.click(mf.x, mf.y); await g.p.keyboard.up('Shift'); await frames(g.p)
    const html = await g.p.evaluate(() => window.bento.file())
    const kept = join(dir, 'votes.bento.html')
    writeFileSync(kept, html)
    await g.ctx.close()
    const r = await fresh(pathToFileURL(kept).href)
    const reopened = await r.p.evaluate(() => JSON.stringify(window.bento.store.page.shapes.map((s) => s.votes ?? null)))
    ok(reopened === JSON.stringify([{ [me2]: 1 }, { 'future@id': 5, keep: { n: 2 }, other: 40 }]), `saved and opened again, every vote is there (${reopened})`)
    // turned notes clustered: a gap apart on screen, by what they cover
    await r.p.evaluate(() => {
      const d = JSON.parse(window.bento.serialize())
      const st = (id, x, rot) => ({ id, kind: 'sticky', x, y: 0, w: 200, h: 200, text: id, ...(rot ? { rot } : {}) })
      d.pages = [{ id: 'p-1', name: 'Turned', shapes: [st('t1', 0, 45), st('t2', 400, 45), st('t3', 800, 0), st('t4', 1200, 30)] }]
      window.bento.loadDoc(JSON.stringify(d))
      window.bento.workshop.cluster(false)
    })
    await frames(r.p); await frames(r.p)
    const tr = await r.p.evaluate(() => Object.fromEntries(['t1', 't2', 't3', 't4'].map((id) => {
      const n = [...document.querySelectorAll('.d-world .d-item')].find((x) => x.dataset.id === id)
      const b = n.getBoundingClientRect()
      return [id, { l: b.left, t: b.top, r: b.right, b: b.bottom }]
    })))
    const tids = Object.keys(tr)
    const tHits = tids.flatMap((a, i) => tids.slice(i + 1).filter((b) => tr[a].l < tr[b].r && tr[b].l < tr[a].r && tr[a].t < tr[b].b && tr[b].t < tr[a].b).map((b) => `${a}/${b}`))
    ok(tHits.length === 0, `clustered turned notes do not overlap on screen (${JSON.stringify(tHits)})`)
    ok(r.requests.length === 0 && r.errors.length === 0, `no request and no page error (${JSON.stringify([r.requests, r.errors])})`)
    await r.ctx.close()
  })()

  // ────────────────────────────────────────── AL. connecting by keyboard
  if (section('AL. connecting by keyboard')) {
    const { ctx, p, errors, requests } = await fresh()
    // A, B, C in a row; D under B; a free text (never a target); a frame round
    // them all (offered last). Nothing joined yet.
    await p.evaluate(() => {
      const doc = JSON.parse(JSON.stringify(window.bento.doc))
      doc.pages = [doc.pages[0]]
      doc.pages[0].shapes = [
        { id: 'f', kind: 'frame', x: 40, y: 40, w: 760, h: 520, text: 'Flow' },
        { id: 'a', kind: 'process', x: 80, y: 120, w: 140, h: 64, text: 'Alpha' },
        { id: 'b', kind: 'process', x: 360, y: 120, w: 140, h: 64, text: 'Beta' },
        { id: 'c', kind: 'process', x: 640, y: 120, w: 140, h: 64, text: 'Gamma' },
        { id: 'd', kind: 'decision', x: 360, y: 420, w: 140, h: 96, text: 'Delta?' },
        { id: 't', kind: 'text', x: 600, y: 300, w: 160, h: 40, text: 'A note' },
      ]
      window.bento.loadDoc(JSON.stringify(doc))
    })
    await frames(p)
    await p.evaluate(() => { window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 }); window.bento.canvas.root.focus() })
    await frames(p)
    // every sentence written into the live region, in order: "once per action"
    // is a count of writes, not the text left at the end
    await p.evaluate(() => {
      window.__said = []
      new MutationObserver((rs) => { for (const r of rs) for (const n of r.addedNodes) window.__said.push(n.textContent) })
        .observe(document.querySelector('.d-sr[aria-live]'), { childList: true, subtree: true, characterData: true })
    })
    const heard = () => p.evaluate(() => window.__said.splice(0))
    const state = () => p.evaluate(() => {
      const edges = window.bento.store.page.shapes.filter((x) => x.kind === 'edge')
      const chip = document.querySelector('.d-link-chip')
      const to = document.querySelector('.d-overlay .d-link-to')
      const r = (n) => { if (!n) return null; const b = n.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height } }
      return {
        sel: [...window.bento.store.selection], depth: window.bento.store.undoDepth,
        live: document.querySelector('.d-sr[aria-live]').textContent,
        edges: JSON.parse(JSON.stringify(edges)), ids: window.bento.store.page.shapes.map((x) => x.id),
        cands: document.querySelectorAll('.d-overlay .d-cand').length, ghost: document.querySelectorAll('.d-overlay .d-ghost').length,
        to: r(to), chip: chip ? { text: chip.textContent, box: r(chip), hidden: chip.getAttribute('aria-hidden') } : null,
        handles: document.querySelectorAll('.d-overlay .d-h').length,
        focus: document.activeElement === window.bento.canvas.root,
      }
    })
    const key = async (k) => { await p.keyboard.press(k); await frames(p) }
    const HELP = 'Tab or the arrow keys choose a shape, Enter connects, Escape cancels.'

    await key('Tab') // reading order: the frame first, then Alpha
    await key('Tab')
    await heard()
    let s = await state()
    ok(isDeepStrictEqual(s.sel, ['a']), `Tab, Tab selects Alpha (${JSON.stringify(s.sel)})`)
    const depth0 = s.depth
    await key('Shift+C')
    const saidStart = await heard()
    ok(saidStart.length === 1, `Shift+C writes the live region once (${JSON.stringify(saidStart)})`)
    s = await state()
    ok(s.live === `Connecting from Alpha. ${HELP} Connect to Beta, Process`, `Shift+C says where it starts, how to go on, and the nearest shape (${JSON.stringify(s.live)})`)
    const beta = await rectOf(p, 'b')
    ok(!!s.to && !!beta && near(s.to.x + 4, beta.x, 2) && near(s.to.y + 4, beta.y, 2) && near(s.to.w - 8, beta.w, 2),
      `the cursor is drawn round Beta on screen (${JSON.stringify(s.to)} vs ${JSON.stringify(beta)})`)
    ok(s.cands === 3 && s.ghost === 1 && s.handles === 0, `the other candidates are outlined (Gamma, Delta?, the frame: ${s.cands}), the line it would draw is shown (${s.ghost}), and no resize handle is offered meanwhile (${s.handles})`)
    ok(!!s.chip && s.chip.text.startsWith('Beta') && s.chip.hidden === 'true' && near(s.chip.box.x, beta.x - 4, 3) && s.chip.box.y + s.chip.box.h <= beta.y,
      `a chip names it just above it, hidden from the screen reader that already heard it (${JSON.stringify(s.chip)})`)
    ok(s.edges.length === 0 && s.depth === depth0, `starting changed nothing (${s.edges.length} edges, depth ${s.depth})`)

    await key('ArrowRight')
    s = await state()
    ok(s.live === 'Connect to Gamma, Process', `ArrowRight moves the cursor on to Gamma (${JSON.stringify(s.live)})`)
    await key('ArrowRight')
    s = await state()
    ok(s.live === 'No shape that way', `past the last, it says so and stays (${JSON.stringify(s.live)})`)
    await key('ArrowLeft')
    s = await state()
    ok(s.live === 'Connect to Beta, Process', `ArrowLeft goes back to Beta, the shape level with it, not Delta? below (${JSON.stringify(s.live)})`)
    await key('Delete')
    s = await state()
    ok(s.ids.includes('a') && s.live === HELP, `Delete in the mode deletes nothing and says which keys work (${JSON.stringify(s.live)})`)
    await heard()
    await key('Enter')
    const saidEnter = await heard()
    ok(isDeepStrictEqual(saidEnter, ['Connected Alpha to Beta']), `Enter writes "Connected Alpha to Beta" and nothing else: the new selection is not announced over it (${JSON.stringify(saidEnter)})`)
    s = await state()
    const ab = s.edges[0]
    ok(s.edges.length === 1 && ab.from.el === 'a' && ab.to.el === 'b' && ab.route === undefined && Number.isFinite(ab.from.x) && Number.isFinite(ab.to.y),
      `Enter makes one connector glued Alpha → Beta, elbow by default (${JSON.stringify(ab)})`)
    ok(s.depth === depth0 + 1, `it is one undo step (depth ${depth0} → ${s.depth})`)
    ok(s.live === 'Connected Alpha to Beta' && isDeepStrictEqual(s.sel, ['b']) && s.cands === 0 && !s.chip,
      `it says "Connected Alpha to Beta" once, selects Beta to carry on from, and the cursor is gone (${JSON.stringify([s.live, s.sel, s.cands, s.chip])})`)

    await key('Shift+C')
    s = await state()
    ok(s.live.endsWith('Connect to Gamma, Process'), `from Beta the first offer is Gamma, not Alpha (already joined) (${JSON.stringify(s.live)})`)
    await key('Tab')
    s = await state()
    ok(s.live === 'Connect to Delta?, Decision', `Tab goes on to the next nearest, Delta? (${JSON.stringify(s.live)})`)
    await key('Shift+Tab')
    await key('Enter')
    s = await state()
    const bc = s.edges.find((e) => e.from.el === 'b')
    ok(s.edges.length === 2 && bc?.to.el === 'c' && s.depth === depth0 + 2 && s.live === 'Connected Beta to Gamma',
      `Shift+Tab back to Gamma and Enter: Beta → Gamma, one more step (${JSON.stringify([bc, s.depth, s.live])})`)

    await key('I')
    s = await state()
    ok(s.live === 'Gamma: 1 in, from Beta', `I on Gamma says its one connection (${JSON.stringify(s.live)})`)
    await key('Shift+C')
    s = await state()
    ok(s.live.endsWith('Connect to Delta?, Decision'), `from Gamma the first offer is Delta?, the nearest not yet joined (${JSON.stringify(s.live)})`)
    await key('ArrowUp')
    s = await state()
    ok(s.live === 'Connect to Beta, Process, already connected', `ArrowUp from the cursor finds Beta above it, and says it is already joined (${JSON.stringify(s.live)})`)
    await key('ArrowDown')
    await key('Shift+Enter')
    s = await state()
    const dc = s.edges.find((e) => e.from.el === 'd')
    ok(s.edges.length === 3 && dc?.to.el === 'c' && s.live === 'Connected Delta? to Gamma' && isDeepStrictEqual(s.sel, ['d']),
      `Shift+Enter connects the other way, Delta? → Gamma (${JSON.stringify([dc, s.live, s.sel])})`)

    // Escape: nothing made, nothing moved, the selection kept
    const before = s
    await key('Shift+C')
    await heard()
    await key('Escape')
    const saidEsc = await heard()
    ok(isDeepStrictEqual(saidEsc, ['Connecting cancelled']), `Escape writes one sentence (${JSON.stringify(saidEsc)})`)
    s = await state()
    ok(s.live === 'Connecting cancelled' && s.edges.length === 3 && s.depth === before.depth && isDeepStrictEqual(s.sel, ['d']) && !s.chip && s.cands === 0 && !s.to && s.focus,
      `Escape cancels cleanly: said once, no connector, same selection, no cursor, focus kept (${JSON.stringify([s.live, s.edges.length, s.sel, s.chip])})`)

    // Ctrl/Cmd+Z ends the mode and undoes the last connector
    await key('Shift+C')
    await key('ControlOrMeta+z')
    s = await state()
    ok(s.edges.length === 2 && !s.to && !s.chip, `Ctrl+Z ends the mode and takes back one connector (${s.edges.length} edges)`)
    await key('ControlOrMeta+Shift+z')
    s = await state()
    ok(s.edges.length === 3, `and redo puts it back (${s.edges.length})`)

    // a connector: what E selects, I says
    await p.evaluate(() => window.bento.select(['b']))
    await frames(p)
    await key('e')
    s = await state()
    const said = s.live
    await p.evaluate((id) => window.bento.store.change(() => { window.bento.store.page.shapes.find((x) => x.id === id).text = 'next' }), s.sel[0])
    await key('i')
    s = await state()
    const one = s.edges.find((e) => e.id === s.sel[0])
    ok(/^Connector from (Alpha|Beta) to (Beta|Gamma)$/.test(said) && s.live === `${said}, label: next`,
      `E selects a connector and says its ends; I says them with its label (${JSON.stringify([said, s.live, one?.from.el, one?.to.el])})`)
    await p.evaluate(() => window.bento.select(['b']))
    await frames(p)
    await key('i')
    s = await state()
    ok(s.live === 'Beta: 1 in, from Alpha' + (said.startsWith('Connector from Alpha') ? ' (next)' : '') + '; 1 out, to Gamma' + (said.startsWith('Connector from Beta') ? ' (next)' : ''),
      `I on Beta says one in and one out, with the label (${JSON.stringify(s.live)})`)
    await p.evaluate(() => window.bento.select(['t']))
    await frames(p)
    await key('Shift+C')
    s = await state()
    ok(s.live === 'Select one shape to connect from' && !s.to, `free text cannot start a connector, and says so (${JSON.stringify(s.live)})`)

    // focus leaving the canvas ends the mode; the outline, opened by keyboard, says both ways
    await p.evaluate(() => window.bento.select(['b']))
    await frames(p)
    await key('Shift+C')
    const inMode = await state()
    await p.locator('button[aria-label^="Outline"]').focus()
    await frames(p)
    s = await state()
    ok(!!inMode.to && !s.to && !s.chip && s.edges.length === inMode.edges.length, `moving focus off the canvas ends the mode and takes the cursor away (${JSON.stringify([!!inMode.to, s.to, s.chip])})`)
    await p.keyboard.press('Enter')
    await p.waitForFunction(() => document.querySelectorAll('.d-outline .d-row').length > 0, null, { timeout: 3000 }).catch(() => {})
    const rows = await p.evaluate(() => [...document.querySelectorAll('.d-outline .d-row')].map((r) => r.textContent))
    const gamma = rows.find((r) => r.startsWith('Gamma')) ?? ''
    ok(/connected from Beta.*Delta\?/.test(gamma) || /connected from Delta\?.*Beta/.test(gamma), `the outline row for Gamma says what it is connected from (${JSON.stringify(gamma)})`)

    // a held key: the Enter or Escape that ends the mode auto-repeats, and a
    // repeat is not a new press (no label editor on the shape connected to,
    // no dropped selection)
    await p.evaluate(() => { window.bento.canvas.root.focus(); window.bento.select(['a']) })
    await frames(p)
    const held = async (k) => { await p.keyboard.down(k); await p.keyboard.down(k); await p.keyboard.down(k); await p.keyboard.up(k); await frames(p) }
    let e0 = (await state()).edges.length
    await key('Shift+C')
    await heard()
    await held('Enter')
    s = await state()
    const saidHeld = await heard()
    ok(s.edges.length === e0 + 1 && s.sel.length === 1 && s.sel[0] !== 'a' && !(await p.evaluate(() => !!document.querySelector('textarea.d-edit'))) && s.focus
      && saidHeld.length === 1 && saidHeld[0].startsWith('Connected Alpha to '),
      `holding Enter makes one connector and says so once; its repeats open no label editor (${JSON.stringify([s.edges.length - e0, s.sel, saidHeld, s.focus])})`)
    const reset = async () => { await p.evaluate(() => { window.bento.canvas.root.focus(); window.bento.select(['a']) }); await frames(p) }
    await reset() // each row on its own: a held Enter that went wrong left an editor open
    await key('Shift+C')
    await held('Escape')
    s = await state()
    ok(isDeepStrictEqual(s.sel, ['a']) && s.live === 'Connecting cancelled' && !s.to,
      `holding Escape cancels and keeps the selection; its repeats do not clear it (${JSON.stringify([s.sel, s.live])})`)

    // the shape under the cursor goes (a peer, a script) while connecting: the
    // cursor moves on and SAYS where, so Enter never connects to a shape other
    // than the one last named
    await reset()
    await key('Shift+C')
    const was = (await state()).live
    const gone = await p.evaluate(() => { const c = window.bento.canvas; return c.link?.to })
    await heard()
    await p.evaluate((id) => window.bento.store.change(() => { const sh = window.bento.store.page.shapes; sh.splice(sh.findIndex((x) => x.id === id), 1) }), gone)
    await frames(p)
    const saidMove = await heard()
    s = await state()
    const nowName = s.chip?.text.match(/^(.*?)Enter connects/)?.[1] ?? '?'
    ok(!!gone && !!s.to && saidMove.length === 1 && saidMove[0].startsWith(`Connect to ${nowName}, `) && s.live === saidMove[0],
      `its target deleted, the cursor moves to the next shape and says it (${JSON.stringify([was, gone, saidMove, nowName])})`)
    e0 = s.edges.length
    await key('Enter')
    s = await state()
    ok(s.edges.length === e0 + 1 && s.live === `Connected Alpha to ${nowName}`, `and Enter connects to the shape it named (${JSON.stringify(s.live)})`)
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }

  // ───────────────────────────────────────────────── AM. change shape
  if (section('AM. change shape')) {
    const { ctx, p, requests, errors } = await fresh()
    // a build without the feature fails a row here rather than stopping the rig
    try {
      const R = (id, x, y, over = {}) => ({ id, kind: 'rect', x, y, w: 140, h: 80, ...over })
      await p.evaluate((shapes) => window.bento.loadDoc(JSON.stringify({ format: 'bento/draw', version: 1, docId: 'swap', title: 'Swap', router: 2, pages: [{ id: 'p-1', name: 'P', shapes }] })), [
        R('a', 0, 0, { text: 'Order' }), R('q', 300, 0, { text: 'Approved?', fill: '#BFE8B2', rot: 0, future: 'kept' }),
        { id: 'pin', kind: 'edge', from: { el: 'a', side: 'right', x: 140, y: 40 }, to: { el: 'q', side: 'left', x: 300, y: 40 } },
        { id: 'ride', kind: 'edge', route: 'straight', from: { el: 'q', x: 370, y: 40 }, to: { x: 600, y: 220 } },
        R('L', 0, 260, { locked: true, text: 'Locked' }), { id: 'F', kind: 'frame', x: 600, y: 300, w: 300, h: 200, text: 'Frame' },
        R('B', 200, 260),
      ])
      await p.waitForTimeout(100)
      await frames(p)
      /** the drawn ends of a connector, and the drawn box of a shape, in viewport pixels */
      const ends = (id) => p.evaluate((id) => {
        const path = document.querySelector(`.d-world .d-item[data-id="${id}"] path`)
        if (!path) return null
        const m = path.getScreenCTM()
        const at = (l) => { const q = path.getPointAtLength(l); return { x: m.a * q.x + m.c * q.y + m.e, y: m.b * q.x + m.d * q.y + m.f } }
        return { a: at(0), b: at(path.getTotalLength()) }
      }, id)
      /** is the drawn outline of a shape filled at a corner of its box (a rectangle) or not (a diamond)? */
      const corner = (id) => p.evaluate((id) => {
        const path = document.querySelector(`.d-world .d-item[data-id="${id}"] path`)
        const pt = path.ownerSVGElement.createSVGPoint()
        pt.x = 4; pt.y = 4
        return path.isPointInFill(pt)
      }, id)
      const kindOf = async (id) => (await item(p, id))?.kind
      const depth = () => p.evaluate(() => window.bento.store.undoDepth)
      const openSub = async (name) => {
        const r = await p.evaluate((name) => { const b = [...document.querySelectorAll('.d-ctx .d-ctx-item')].reverse().find((x) => x.querySelector('.d-ctx-text').textContent === name); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.x + 30, y: q.y + q.height / 2 } }, name)
        if (r) { await p.mouse.move(r.x, r.y); await frames(p) }
        return !!r
      }
      const clickRow = async (cmd) => {
        const r = await p.evaluate((cmd) => { const b = document.querySelector(`.d-ctx [data-cmd="${cmd}"]`); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 } }, cmd)
        if (r) { await p.mouse.click(r.x, r.y); await frames(p) }
        return !!r
      }

      // before: a rectangle, and the line that rides its outline leaves by its bottom
      const box0 = await rectOf(p, 'q')
      const ride0 = await ends('ride')
      ok(await corner('q') && near(ride0.a.y, box0.y + box0.h, 1.5), `before: q is a rectangle, the riding line leaves by its bottom (${Math.round(ride0.a.y)} vs ${Math.round(box0.y + box0.h)})`)

      // right-click q → Change shape › Flowchart › Decision
      const d0 = await depth()
      const qm = await midOf(p, 'q')
      await p.mouse.click(qm.x, qm.y, { button: 'right' })
      await frames(p)
      const opened = await openSub('Change shape')
      const first = await p.evaluate(() => { const m = [...document.querySelectorAll('.d-ctx')].at(-1); return [...m.querySelectorAll('.d-ctx-item')].map((b) => b.querySelector('.d-ctx-text').textContent) })
      ok(opened && JSON.stringify(first) === JSON.stringify(['Find a shape…', 'Basic', 'Flowchart', 'UML', 'Network and cloud', 'Whiteboard']),
        `a right-click on a shape offers Change shape: the picker, then the groups (${JSON.stringify(first)})`)
      await openSub('Flowchart')
      const rows = await p.evaluate(() => { const m = [...document.querySelectorAll('.d-ctx')].at(-1); return [...m.querySelectorAll('.d-ctx-item')].map((b) => { const i = b.querySelector('.d-ctx-ico svg')?.getBoundingClientRect(); return { cmd: b.dataset.cmd, ico: !!i && i.width > 8 && i.height > 4 } }) })
      ok(rows.length >= 10 && rows.every((r) => r.ico) && rows.some((r) => r.cmd === 'shape-decision'), `Flowchart lists its kinds, each with its outline drawn (${rows.length} rows)`)
      ok(await clickRow('shape-decision'), 'and Decision is a row')
      const q1 = await item(p, 'q')
      ok(q1?.kind === 'decision' && q1.text === 'Approved?' && q1.fill === '#BFE8B2' && q1.future === 'kept' && q1.x === 300 && q1.w === 140 && await depth() === d0 + 1,
        `q is a decision, its text, fill, box and an unknown key kept, in one undo step (${JSON.stringify(q1)})`)
      ok(!(await corner('q')), 'it is drawn as a diamond: the corner of its box is outside the outline')
      ok(await p.evaluate(() => !document.querySelector('.d-ctx') && document.activeElement === window.bento.canvas.root), 'the menu is gone and the canvas has the focus')

      // the connectors: still glued, drawn to the diamond's outline
      const box1 = await rectOf(p, 'q')
      const pin1 = await ends('pin'), ride1 = await ends('ride')
      const e1 = await item(p, 'pin')
      ok(e1.to.el === 'q' && e1.to.side === 'left', 'the side-pinned connector is still glued to q, by its left side')
      ok(near(pin1.b.x, box1.x, 1.5) && near(pin1.b.y, box1.y + box1.h / 2, 1.5), `and is drawn to the diamond's left vertex (${Math.round(pin1.b.x)},${Math.round(pin1.b.y)} vs ${Math.round(box1.x)},${Math.round(box1.y + box1.h / 2)})`)
      const cx = box1.x + box1.w / 2, cy = box1.y + box1.h / 2
      const onDiamond = Math.abs(ride1.a.x - cx) / (box1.w / 2) + Math.abs(ride1.a.y - cy) / (box1.h / 2)
      ok(Math.abs(onDiamond - 1) < 0.04 && ride1.a.y < box0.y + box0.h - 8, `the riding connector now starts on the diamond's edge, not the old box's (${onDiamond.toFixed(3)})`)

      // one undo: the rectangle, and its lines, as they were
      await p.keyboard.press('Control+z')
      await frames(p)
      const ride2 = await ends('ride')
      ok(await kindOf('q') === 'rect' && await corner('q') && near(ride2.a.x, ride0.a.x, 1) && near(ride2.a.y, ride0.a.y, 1), 'one undo gives the rectangle back, and its line leaves by its bottom again')

      // the palette: Change shape… opens the picker, which finds by name
      await p.evaluate(() => window.bento.select(['q']))
      await frames(p)
      await p.keyboard.press('Control+k')
      await p.keyboard.type('change shape')
      await p.keyboard.press('Enter')
      await frames(p)
      const picker = await p.evaluate(() => {
        const w = document.querySelector('.d-kindpick .d-shapes')
        if (!w) return null
        const r = w.getBoundingClientRect()
        return { focus: document.activeElement?.classList.contains('d-find'), groups: [...w.querySelectorAll('.d-caption')].map((c) => c.textContent), on: w.querySelector('[aria-checked="true"]')?.dataset.kind, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight }
      })
      ok(picker?.focus && picker.on === 'rect' && picker.inside && JSON.stringify(picker.groups) === JSON.stringify(['Basic', 'Flowchart', 'UML', 'Network and cloud', 'Whiteboard']),
        `the palette's Change shape… opens the picker on screen, its field focused, the rectangle marked (${JSON.stringify(picker)})`)
      const d1 = await depth()
      await p.keyboard.type('decis')
      const found = await p.evaluate(() => [...document.querySelectorAll('.d-kindpick .bkm-item')].map((b) => b.dataset.kind))
      await p.keyboard.press('Enter')
      await frames(p)
      ok(JSON.stringify(found) === '["decision"]' && await kindOf('q') === 'decision' && await depth() === d1 + 1, `typing finds Decision; Enter makes q one, one step (${JSON.stringify(found)})`)
      ok(await p.evaluate(() => !document.querySelector('.d-kindpick') && document.activeElement === window.bento.canvas.root), 'the picker is gone and the focus is back on the canvas')
      // by keyboard alone: ↓ into the list, an arrow, Enter
      await p.keyboard.press('Control+k')
      await p.keyboard.type('change shape')
      await p.keyboard.press('Enter')
      await p.keyboard.press('ArrowDown')
      await p.keyboard.press('ArrowRight')
      const second = await p.evaluate(() => document.activeElement?.dataset.kind)
      await p.keyboard.press('Enter')
      await frames(p)
      ok(second === 'round' && await kindOf('q') === 'round', `↓ and → walk the kinds; Enter picks (${second})`)
      // Escape closes it, changes nothing, and gives the focus back
      await p.keyboard.press('Control+k')
      await p.keyboard.type('change shape')
      await p.keyboard.press('Enter')
      await p.keyboard.press('Escape')
      await frames(p)
      ok(await p.evaluate(() => !document.querySelector('.d-kindpick') && document.activeElement === window.bento.canvas.root) && await kindOf('q') === 'round', 'Escape closes the picker, changes nothing, and the canvas has the focus')

      // a locked shape is left, and the person is told; a frame is never changed
      await p.evaluate(() => { document.querySelector('.d-toast').textContent = ''; window.bento.select(['q', 'L', 'F']) })
      await frames(p)
      ok(await p.evaluate(() => window.bento.commands.run('shape-ellipse')), 'a selection with a locked shape and a frame still takes Ellipse')
      await frames(p)
      const toastText = await p.evaluate(() => { const n = document.querySelector('.d-toast'); return n.hidden ? '' : n.textContent })
      ok(await kindOf('q') === 'ellipse' && await kindOf('L') === 'rect' && await kindOf('F') === 'frame' && /\(1\)/.test(toastText),
        `q becomes an ellipse; the locked one and the frame do not, and a note says one locked shape was left (${toastText})`)
      await p.evaluate(() => window.bento.select(['F']))
      await frames(p)
      const fm = await toClient(p, { x: 750, y: 300 })
      await p.mouse.click(fm.x, fm.y, { button: 'right' })
      await frames(p)
      ok(await p.evaluate(() => !!document.querySelector('.d-ctx-root') && ![...document.querySelectorAll('.d-ctx-root .d-ctx-text')].some((x) => x.textContent === 'Change shape')), 'a frame\'s menu has no Change shape')
      await p.keyboard.press('Escape')

      // a window that changes size (a phone's keyboard, called up by the
      // field) moves the picker back on screen; it does not close it
      await p.keyboard.press('Escape')
      await p.evaluate(() => window.bento.select(['q']))
      await frames(p)
      await p.evaluate(() => window.bento.commands.run('change-shape'))
      await frames(p)
      await p.setViewportSize({ width: 1440, height: 380 })
      await frames(p)
      const shrunk = await p.evaluate(() => {
        const w = document.querySelector('.d-kindpick .d-shapes')
        if (!w) return null
        const r = w.getBoundingClientRect()
        return { focus: document.activeElement?.classList.contains('d-find'), inside: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, h: Math.round(r.height) }
      })
      ok(shrunk?.focus && shrunk.inside, `a smaller window keeps the picker open, inside it, with its field focused (${JSON.stringify(shrunk)})`)
      await p.keyboard.type('hexag')
      await p.keyboard.press('Enter')
      await frames(p)
      ok(await kindOf('q') === 'hexagon', 'and it still picks')
      await p.setViewportSize({ width: 1440, height: 900 })
      await frames(p)

      // free text is only its words: a shape without any stays as it was
      await p.evaluate(() => { document.querySelector('.d-toast').textContent = ''; window.bento.select([]) })
      await frames(p)
      const d2 = await depth()
      const bm = await midOf(p, 'B')
      await p.mouse.click(bm.x, bm.y, { button: 'right' })
      await frames(p)
      await openSub('Change shape')
      await openSub('Whiteboard')
      ok(await clickRow('shape-text'), 'Whiteboard › Text is a row for a shape without words')
      const blankNote = await p.evaluate(() => { const n = document.querySelector('.d-toast'); return n.hidden ? '' : n.textContent })
      ok(await kindOf('B') === 'rect' && await depth() === d2 && /without text.*\(1\)/.test(blankNote),
        `it does not become an invisible text box: it stays a rectangle, no undo step, and a note says so (${blankNote})`)

      await p.keyboard.press('Escape')
    } catch (e) {
      ok(false, `the section ran to its end (${String(e?.message ?? e).split('\n')[0]})`)
    }
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()

    // a read-only drawing (the file's own mode, which loadDoc keeps): nothing to change
    const shell = readFileSync(fileURLToPath(SHELL_URL), 'utf8')
    const EMPTY = '<script type="application/bento+json" id="bento-doc"><' + '/script>'
    const file = join(dir, 'swap-ro.bento.html')
    const ro = JSON.stringify({ format: 'bento/draw', version: 1, docId: 'swap-ro', title: 'RO', router: 2, readonly: true, pages: [{ id: 'p-1', name: 'P', shapes: [{ id: 'a', kind: 'rect', x: 0, y: 0, w: 140, h: 80 }] }] })
    writeFileSync(file, shell.replace(EMPTY, () => EMPTY.replace('><', '>' + ro + '<')))
    const r = await fresh(pathToFileURL(file).href)
    const am = await midOf(r.p, 'a')
    await r.p.mouse.click(am.x, am.y, { button: 'right' })
    await frames(r.p)
    const roRows = await r.p.evaluate(() => [...document.querySelectorAll('.d-ctx-root .d-ctx-text')].map((x) => x.textContent))
    const ran = await r.p.evaluate(() => { window.bento.select(['a']); return window.bento.commands.run('change-shape') || window.bento.commands.run('shape-diamond') })
    ok(await r.p.evaluate(() => window.bento.store.readOnly) && roRows.length > 0 && !roRows.includes('Change shape') && !ran && (await item(r.p, 'a')).kind === 'rect',
      `a read-only drawing offers no Change shape, and the commands refuse (${JSON.stringify(roRows)})`)
    ok(r.errors.length === 0 && r.requests.length === 0, 'no page error, no request')
    await r.ctx.close()
  }

  // ───────────────── AQ. what only the whole build showed (integration)
  if (section('AQ. the whole build together')) {
    const { ctx, p, requests, errors } = await fresh()
    const depth = () => p.evaluate(() => window.bento.store.undoDepth)
    const at = async (id) => { const s = await item(p, id); return [s.x, s.y] }
    await p.evaluate(() => {
      window.showSaveFilePicker = () => { window.__picks = (window.__picks ?? 0) + 1; return Promise.reject(new DOMException('no', 'AbortError')) }
      const d = JSON.parse(window.bento.serialize())
      d.pages = [
        { id: 'p1', name: 'One', shapes: [
          { id: 'a', kind: 'rect', x: 203, y: 201, w: 140, h: 80, text: 'A' }, { id: 'b', kind: 'rect', x: 203, y: 403, w: 200, h: 80, text: 'B' },
          { id: 'i', kind: 'ink', x: 500, y: 500, w: 60, h: 40, ink: [0, 0, 128, 100, 100, 128] },
        ] },
        { id: 'p2', name: 'Two', shapes: [] },
      ]
      window.bento.loadDoc(JSON.stringify(d))
      window.bento.canvas.setCamera({ x: 0, y: 0, z: 1 })
    })
    await frames(p)

    // every preset can be reached: inside the panel, at a wide window and a narrow one
    const reach = []
    for (const width of [1440, 1024]) {
      await p.setViewportSize({ width, height: 800 })
      await p.evaluate(() => window.bento.select(['a']))
      await frames(p); await p.waitForTimeout(250)
      reach.push(await p.evaluate(() => {
        const box = document.querySelector('.d-format').getBoundingClientRect()
        const btns = [...document.querySelectorAll('.d-format .d-presets button')].filter((b) => b.offsetWidth).map((b) => b.getBoundingClientRect())
        return { n: btns.length, out: btns.filter((r) => r.left < box.left - 0.5 || r.right > box.right + 0.5).length, oneRow: (() => { const rs = [...document.querySelectorAll('.d-bar > *')].filter((n) => n.offsetWidth && n.offsetHeight).map((n) => n.getBoundingClientRect()); return Math.max(...rs.map((r) => r.top)) < Math.min(...rs.map((r) => r.bottom)) })() }
      }))
    }
    ok(reach.every((r) => r.n >= 9 && r.out === 0), `every size, fill style and Sketch is inside the Format panel at 1440 and 1024 px (${JSON.stringify(reach)})`)
    ok(reach[1].oneRow, 'the bar is one row at 1024 px')
    await p.setViewportSize({ width: 1440, height: 900 })
    await p.waitForTimeout(250)

    // undo, and a page turn, in the middle of a drag: the drag goes back, whole
    const drag = async (id, mid) => {
      await p.evaluate(() => window.bento.select([]))
      await frames(p)
      const m = await midOf(p, id)
      await p.mouse.move(m.x, m.y); await p.mouse.down()
      await p.mouse.move(m.x + 40, m.y + 30); await p.mouse.move(m.x + 90, m.y + 50)
      await frames(p)
      const during = await at(id)
      await mid()
      await p.mouse.move(m.x + 160, m.y + 60)
      await p.mouse.up(); await frames(p)
      return during
    }
    // something to undo, so Ctrl+Z is on
    await p.evaluate(() => window.bento.store.change(() => { window.bento.store.page.shapes.find((x) => x.id === 'b').fill = '#FFE08A' })); await frames(p)
    const d0 = await depth()
    const moved = await drag('a', () => p.keyboard.press('Control+z'))
    ok(moved[0] > 250 && JSON.stringify(await at('a')) === '[203,201]' && await depth() === d0 && (await item(p, 'b')).fill === '#FFE08A', `Ctrl+Z in the middle of a drag puts the drag back and nothing else (${JSON.stringify([moved, await at('a'), d0, await depth()])})`)
    await drag('a', () => p.evaluate(() => window.bento.store.openPage('p2')))
    const page = await p.evaluate(() => window.bento.store.pageId)
    await p.evaluate(() => window.bento.store.openPage('p1')); await frames(p)
    ok(page === 'p2' && JSON.stringify(await at('a')) === '[203,201]' && await depth() === d0, `a page turned in the middle of a drag puts it back too (${JSON.stringify([page, await at('a')])})`)

    // Shift holds an axis exactly, for a shape that is off the grid
    await p.keyboard.down('Shift')
    const free = await drag('b', async () => {})
    await p.keyboard.up('Shift')
    ok(free[1] === 403 && (await at('b'))[1] === 403 && (await at('b'))[0] > 260, `a Shift-drag to the right leaves y exactly where it was, off the grid (${JSON.stringify(await at('b'))})`)
    await p.evaluate(() => window.bento.store.undo()); await frames(p)

    // while a label is written, Save and Present are the app's, and take the label
    const inLabel = async (key, text) => {
      await p.evaluate(() => { window.bento.select(['a']); window.bento.canvas.root.focus(); window.__kept = null; addEventListener('keydown', (e) => { if (e.key === 'F5' || (e.ctrlKey && e.key === 's')) setTimeout(() => { window.__kept = e.defaultPrevented }) }, true) })
      await p.keyboard.press('Enter'); await frames(p)
      await p.keyboard.type(text)
      await p.keyboard.press(key); await p.waitForTimeout(150)
      return [await p.evaluate(() => window.__kept), (await item(p, 'a')).text]
    }
    const saved = await inLabel('Control+s', 'Saved')
    const picks = await p.evaluate(() => window.__picks ?? 0)
    const shown = await inLabel('F5', 'Shown')
    const on = await p.evaluate(() => !!window.bento.presenting())
    await p.keyboard.press('Escape'); await frames(p)
    ok(saved[0] === true && saved[1] === 'Saved' && picks === 1, `Ctrl+S in a label saves once, with the label as typed (${JSON.stringify([saved, picks])})`)
    ok(shown[0] === true && shown[1] === 'Shown' && on, `F5 in a label presents instead of reloading (${JSON.stringify([shown, on])})`)

    // the panel's fields: Escape ends a scrub, Ctrl+Z undoes what the arrows did
    await p.evaluate(() => { window.bento.select(['a']); window.bento.canvas.root.focus() }); await frames(p)
    const field = p.locator('.d-format').getByRole('textbox', { name: 'Width', exact: true })
    const grip = await field.evaluate((n) => { const r = n.closest('.d-mini').querySelector('.d-scrub').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
    const w0 = await depth()
    await p.mouse.move(grip.x, grip.y); await p.mouse.down(); await p.mouse.move(grip.x + 40, grip.y); await frames(p)
    const wide = (await item(p, 'a')).w
    await p.keyboard.press('Escape'); await p.mouse.move(grip.x + 60, grip.y); await p.mouse.up(); await frames(p)
    ok(wide === 180 && (await item(p, 'a')).w === 140 && await depth() === w0 && await p.evaluate(() => window.bento.store.selection.has('a')), `Escape while scrubbing Width puts it back and keeps the selection (${JSON.stringify([wide, (await item(p, 'a')).w])})`)
    await field.focus(); await p.keyboard.press('ArrowUp'); await frames(p)
    const up = (await item(p, 'a')).w
    await p.keyboard.press('Control+z'); await frames(p)
    ok(up === 141 && (await item(p, 'a')).w === 140, `Ctrl+Z in a field undoes what an arrow key did there (${JSON.stringify([up, (await item(p, 'a')).w])})`)

    // Find beside an open library
    await p.evaluate(() => { window.bento.canvas.root.focus(); window.bento.commands.run('library') }); await frames(p)
    await p.evaluate(() => { window.bento.canvas.root.focus(); window.bento.commands.run('find') }); await frames(p)
    const beside = await p.evaluate(() => ['.d-findbar', '.d-lib'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [r.left, r.right] }))
    ok(beside[0][1] > beside[0][0] && beside[0][1] <= beside[1][0], `Find is beside the open library, not under it (${JSON.stringify(beside)})`)
    await p.keyboard.press('Escape')
    await p.evaluate(() => window.bento.commands.run('library'))

    // a draw.io file cannot hold ink: the person is told
    await p.click('.d-bar [aria-label="More"]')
    const down = p.waitForEvent('download', { timeout: 5000 }).catch(() => null)
    await p.locator('.bkm-open').getByText(/draw\.io/).last().click()
    const got = await down; await frames(p)
    const said = await p.evaluate(() => document.body.innerText.includes('1 freehand strokes and pictures are plain boxes in the draw.io file.'))
    ok(!!got && said, `exporting ink to draw.io says it is a plain box there (${JSON.stringify([!!got, said])})`)
    ok(requests.length === 0 && errors.length === 0, `no request and no page error (${JSON.stringify([requests, errors])})`)
    await ctx.close()
  }
  // ─────────── AR. two people: the panel's fields
  if (section("AR. two people: the panel's fields")) {
    const { quiet, world, same, byA, docByA, settle, moveOther, shapeOf, depthOf, field, compose } = twoPeople()
    const WORDS = 'abcdefghijklmnop'
    {
      const w = await world(), { A, B, ctx } = w
      await B.evaluate(() => window.bento.select(['b2'])); await frames(B)
      await field(B, 'Width').click(); await B.keyboard.press('Control+a'); await B.keyboard.type('3')
      const d0 = await depthOf(B)
      await moveOther(w)
      const mid = [(await shapeOf(B, 'b2')).w, (await shapeOf(A, 'b2')).w, await depthOf(B) - d0]
      await B.keyboard.type('45'); await B.keyboard.press('Enter'); await settle(w)
      ok(JSON.stringify(mid) === '[160,160,0]' && (await shapeOf(B, 'b2')).w === 345 && await depthOf(B) - d0 === 1, `a width half typed when somebody moves another shape is not taken; finished, it is 345 in one undo step (${JSON.stringify([mid, (await shapeOf(B, 'b2')).w, await depthOf(B) - d0])})`)

      // the same width changed by A meanwhile: Escape shows theirs, Enter takes mine
      await field(B, 'Width').click(); await B.keyboard.press('Control+a'); await B.keyboard.type('7')
      await byA(w, (g) => { g.shapes.find((s) => s.id === 'b2').w = 222 })
      await B.keyboard.press('Escape'); await frames(B)
      const back = [await field(B, 'Width').inputValue(), (await shapeOf(B, 'b2')).w, await depthOf(B) - d0]
      await field(B, 'Width').click(); await B.keyboard.press('Control+a'); await B.keyboard.type('18')
      await byA(w, (g) => { g.shapes.find((s) => s.id === 'b2').w = 230 })
      await B.keyboard.type('0'); await B.keyboard.press('Enter'); await settle(w)
      ok(JSON.stringify(back) === '["222",222,1]' && (await shapeOf(A, 'b2')).w === 180, `their width while mine is typed: Escape shows theirs and records nothing, Enter takes mine (${JSON.stringify([back, (await shapeOf(A, 'b2')).w])})`)

      // typed, then another shape is pressed: it is the first shape's width
      await field(B, 'Width').click(); await B.keyboard.press('Control+a'); await B.keyboard.type('200')
      await moveOther(w, 2)
      const n = await midOf(B, 'n'); await B.mouse.click(n.x, n.y); await settle(w)
      ok((await shapeOf(B, 'b2')).w === 200 && (await shapeOf(B, 'n')).w === 120, `a width typed and left by pressing another shape is the first shape's (${(await shapeOf(B, 'b2')).w}, ${(await shapeOf(B, 'n')).w})`)

      // the shape deleted under the field: nothing else takes the number
      await B.evaluate(() => window.bento.select(['b2'])); await frames(B)
      await field(B, 'Width').click(); await B.keyboard.press('Control+a'); await B.keyboard.type('9')
      const d1 = await depthOf(B)
      await byA(w, (g) => { g.shapes = g.shapes.filter((s) => s.id !== 'b2') })
      await B.keyboard.type('99'); await B.keyboard.press('Enter'); await settle(w)
      const after = await B.evaluate(() => window.bento.store.page.shapes.map((s) => `${s.id}${s.w}`).join())
      ok(after === 'b1200,a1160,n120' && await depthOf(B) === d1, `the shape deleted while its width is typed: the number goes nowhere (${after}, ${await depthOf(B) - d1} steps)`)
      await ctx.close()
    }
    {
      const w = await world(), { B, ctx } = w
      await B.evaluate(() => window.bento.select([])); await frames(B)
      await field(B, 'Page name').click(); await B.keyboard.press('Home')
      for (let i = 0; i < WORDS.length; i += 4) { await B.keyboard.type(WORDS.slice(i, i + 4)); await moveOther(w, i + 1) }
      await B.keyboard.press('Enter'); await settle(w)
      const typed = [await B.evaluate(() => window.bento.doc.pages[0].name), await depthOf(B)]
      ok(JSON.stringify(typed) === JSON.stringify([`${WORDS}One`, 1]), `a page name typed at its start while somebody works keeps its order, one undo step (${JSON.stringify(typed)})`)
      await field(B, 'Page name').click(); await B.keyboard.press('Control+a')
      await compose(B, ['nihon', 'gogo'], () => moveOther(w, 30 + Math.round(performance.now() % 9)))
      await B.keyboard.press('Enter'); await settle(w)
      const comp = [await B.evaluate(() => window.bento.doc.pages[0].name), await depthOf(B)]
      ok(JSON.stringify(comp) === '["nihongogo",2]', `and through an input method, once and in one step (${JSON.stringify(comp)})`)
      // the tab's own rename box
      await B.locator('.d-tab').first().dblclick(); await B.keyboard.type('My')
      await docByA(w, (d) => { d.pages.push({ id: 'p3', name: 'Three', shapes: [] }) })
      await B.keyboard.type(' page'); await B.keyboard.press('Enter'); await settle(w)
      const tabs = [await B.evaluate(() => window.bento.doc.pages.map((g) => g.name).join()), await B.locator('.d-tab').allTextContents(), await depthOf(B)]
      ok(JSON.stringify(tabs) === '["My page,Two,Three",["My page","Two","Three"],3]', `a page renamed in its tab while somebody adds a page (${JSON.stringify(tabs)})`)
      // the page itself deleted while its name is typed
      await field(B, 'Page name').click(); await B.keyboard.press('Control+a'); await B.keyboard.type('Wro')
      await docByA(w, (d) => { d.pages.shift() })
      await B.keyboard.type('ng'); await B.keyboard.press('Enter'); await settle(w)
      const gone = await B.evaluate(() => window.bento.doc.pages.map((g) => g.name).join())
      ok(gone === 'Two,Three', `the page deleted while its name is typed: no other page takes the name (${gone})`)
      await ctx.close()
    }
    quiet()
  }
  // ─────────── AS. two people: page settings
  if (section('AS. two people: page settings')) {
    const { quiet, world, docByA, settle, toastOf, pressOn } = twoPeople()
    {
      const w = await world(), { A, B, ctx } = w
      let turn = 0
      /** A renames the page and gives it a colour, halfway through what B does */
      const set = async () => {
        const n = ++turn
        await A.evaluate((n) => { const st = window.bento.store; st.changeDoc(() => { st.page.name = `Named ${n}`; st.page.bg = ['#fff7ed', '#f0fdf4'][n % 2] }) }, n)
        await settle(w)
      }
      const line = async (pts, between) => {
        const at = await Promise.all(pts.map(([x, y]) => toClient(B, { x, y })))
        await B.mouse.move(at[0].x, at[0].y); await B.mouse.down()
        for (let i = 1; i < at.length; i++) { await B.mouse.move(at[i].x, at[i].y, { steps: 4 }); if (i === Math.floor(at.length / 2)) await between?.() }
        await B.mouse.up(); await frames(B)
      }
      const strokes = () => B.evaluate(() => window.bento.store.page.shapes.filter((s) => s.kind === 'ink').map((s) => [Math.round(s.w), Math.round(s.h)]))
      const wave = (y) => [[560, y], [600, y + 40], [660, y], [700, y + 40], [760, y]]
      for (const [name, key, y] of [['pen', 'p', 400], ['highlighter', 'm', 520]]) {
        const before = (await strokes()).length
        await pressOn(B, key); await line(wave(y), set)
        const now = (await strokes()).slice(before)
        ok(now.length === 1 && near(now[0][0], 200, 24) && near(now[0][1], 40, 24), `the ${name} goes on when somebody renames and recolours the page (${JSON.stringify(now)})`)
      }
      const shown = await B.evaluate(() => [getComputedStyle(window.bento.canvas.root).backgroundColor, document.querySelector('.d-tab.on')?.textContent])
      ok(shown[0] === (turn % 2 ? 'rgb(240, 253, 244)' : 'rgb(255, 247, 237)') && shown[1] === `Named ${turn}`, `and the page here has their colour and name (${JSON.stringify(shown)})`)
      await pressOn(B, 'x'); await line([[600, 380], [600, 470], [600, 500], [600, 580]], set)
      ok((await strokes()).length === 0, `the eraser too: one drag takes both strokes (${(await strokes()).length} left)`)
      await pressOn(B, 'Shift+V'); await line([[540, 20], [700, 20], [700, 150], [540, 150], [540, 24]], set)
      const lasso = await B.evaluate(() => [...window.bento.store.selection].join())
      ok(lasso === 'n', `the lasso (${lasso})`)
      await pressOn(B, 'v'); await B.evaluate(() => window.bento.select(['b2'])); await frames(B)
      const dot = await B.evaluate(() => { const r = [...document.querySelectorAll('.d-h-connect')].map((n) => n.getBoundingClientRect()).sort((a, b) => b.y - a.y)[0]; return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
      await B.mouse.move(dot.x, dot.y); await B.mouse.down(); await B.mouse.move(dot.x + 20, dot.y + 120, { steps: 4 }); await B.mouse.move(dot.x + 20, dot.y + 220, { steps: 4 }); await B.mouse.up()
      await frames(B)
      const picks = [await B.locator('.d-pick').count()]
      await set()
      picks.push(await B.locator('.d-pick').count())
      ok(picks.join() === '1,1', `the kind picker stays open (${picks})`)
      await B.keyboard.press('Escape'); await frames(B)
      await B.evaluate(() => window.bento.select(['b2'])); await pressOn(B, 'Shift+C'); await frames(B)
      await set()
      await B.keyboard.press('Enter'); await frames(B)
      const linked = await B.evaluate(() => window.bento.store.page.shapes.filter((s) => s.kind === 'edge').length)
      ok(linked === 1, `connecting by keyboard (${linked})`)
      // other pages added, moved and deleted: a stroke goes on through each
      const before = (await strokes()).length
      await pressOn(B, 'p')
      await line(wave(640), async () => {
        await docByA(w, (d) => { d.pages.push({ id: 'p3', name: 'Three', shapes: [] }) })
        await docByA(w, (d) => { d.pages.reverse() })
        await docByA(w, (d) => { d.pages = d.pages.filter((g) => g.id !== 'p2') })
      })
      const kept = (await strokes()).slice(before)
      ok(kept.length === 1 && near(kept[0][0], 200, 12) && await B.evaluate(() => window.bento.store.pageId) === 'p1', `other pages added, reordered and deleted end nothing (${JSON.stringify(kept)})`)
      ok(await toastOf(B) === '', 'and nothing is said about it')
      // the page itself
      await pressOn(B, 'p')
      await line(wave(300), () => docByA(w, (d) => { d.pages = d.pages.filter((g) => g.id !== 'p1') }))
      const end = [await B.evaluate(() => window.bento.store.pageId), (await strokes()).length, await toastOf(B)]
      ok(end[0] === 'p3' && end[1] === 0 && /page you were on was deleted/.test(end[2]), `the page being drawn on deleted: the stroke ends, with a sentence (${JSON.stringify(end)})`)
      await ctx.close()
    }
    quiet()
  }
  // ─────────── AT. two people: one label
  if (section('AT. two people: one label')) {
    const { errors, quiet, world, same, byA, settle, shapeOf, depthOf, editing, openLabel, compose } = twoPeople()
    {
      const w = await world(), { A, B, ctx } = w
      const textAt = async (pg, id = 'b1') => (await shapeOf(pg, id))?.text
      await openLabel(B, 'b1')
      const d0 = await depthOf(B)
      await B.keyboard.press('Control+Home'); await B.keyboard.type('X')
      await byA(w, (g) => { const s = g.shapes[0]; s.text = s.text.replace('two', 'twoPQ') })
      const seen = await editing(B)
      await B.keyboard.press('Control+End'); await B.keyboard.type('Y'); await settle(w)
      const live = await textAt(A)
      await B.keyboard.press('Escape'); await settle(w)
      const done = [await textAt(A), await textAt(B), await depthOf(B) - d0]
      ok(seen?.v === 'Xone twoPQ six' && seen.at === 1, `their letters show in the open label, my caret stays where it was (${JSON.stringify(seen)})`)
      ok(live === 'Xone twoPQ sixY', `mine reach them while I type ("${live}")`)
      ok(JSON.stringify(done) === '["Xone twoPQ sixY","Xone twoPQ sixY",1]', `typed at both ends around theirs: every letter once, one undo step (${JSON.stringify(done)})`)
      // undo and redo of that, with more of theirs since
      await byA(w, (g) => { const s = g.shapes[0]; s.text = s.text.replace('six', 'siRx') })
      await B.evaluate(() => window.bento.store.undo()); await settle(w)
      const un = await textAt(A)
      await B.evaluate(() => window.bento.store.redo()); await settle(w)
      ok(un === 'one twoPQ siRx' && await textAt(A) === 'Xone twoPQ siRxY', `undo takes my letters and only mine, redo brings back only them ("${un}", "${await textAt(A)}")`)

      // letters that all look alike: the caret goes by which letter, not by what it says
      await byA(w, (g) => { g.shapes[0].text = 'aaaa' })
      await openLabel(B, 'b1'); await B.keyboard.press('Control+Home'); await B.keyboard.press('ArrowRight'); await B.keyboard.press('ArrowRight')
      await byA(w, (g) => { g.shapes[0].text = 'baaaa' })
      await byA(w, (g) => { g.shapes[0].text = 'baaaaa' })
      await B.keyboard.type('X'); await settle(w)
      const like = await textAt(A)
      ok(like === 'baaXaaa', `the caret keeps its letter among equal ones ("${like}")`)
      // typed in two places with no pause, before anything is sent
      await B.keyboard.press('Control+Home'); await B.keyboard.type('1'); await B.keyboard.press('Control+End'); await B.keyboard.type('2')
      await byA(w, (g) => { const s = g.shapes[0]; s.text = s.text.replace('X', 'XK') })
      await B.keyboard.press('Escape'); await settle(w)
      ok(await textAt(A) === '1baaXKaaa2' && await same(w), `two places typed at once ("${await textAt(A)}")`)

      // an input method: their letters wait for the word to be finished
      await byA(w, (g) => { g.shapes[0].text = 'one two' })
      await openLabel(B, 'b1'); await B.keyboard.press('Control+Home')
      let turn = 0
      await compose(B, ['nihon', 'gogo'], () => byA(w, (g, c) => { const s = g.shapes[0]; s.text = `${c}${s.text}${c}` }, ['Q', 'R'][turn++]))
      const during = await editing(B)
      await B.keyboard.press('Escape'); await settle(w)
      const ime = await textAt(A)
      ok(during !== null && await same(w) && ime.includes('nihon') && ime.includes('gogo') && ime.length === 'one twonihongogoQQRR'.length && ime.endsWith('one twoQR'), `composed while they type at both ends: each word whole, once ("${ime}")`)

      // which of several equal letters: by what it is, not by how the label reads
      await byA(w, (g) => { g.shapes[0].text = 'aaaa' })
      await openLabel(B, 'b1'); await B.keyboard.press('Control+Home'); for (let i = 0; i < 3; i++) await B.keyboard.press('ArrowRight')
      await compose(B, ['ZZ'], async () => { for (const v of ['aaxaa', 'aaaxaa', 'aaaaa']) await byA(w, (g, v) => { g.shapes[0].text = v }, v) })
      await B.keyboard.press('Escape'); await settle(w)
      const equal = await textAt(A)
      // The engine takes "<…>" as ONE letter: sent key by key, each key somebody
      // else types in it at the same moment would leave another copy of it.
      await byA(w, (g) => { g.shapes[0].text = 'a < b and c > d' })
      await openLabel(B, 'b1'); await B.keyboard.press('Control+Home'); for (let i = 0; i < 11; i++) await B.keyboard.press('ArrowRight')
      for (const [m, t] of [['W', '1'], ['X', '2'], ['Y', '3'], ['Z', '4']]) {
        await Promise.all([B.keyboard.type(m), A.evaluate((t) => { const st = window.bento.store; st.change(() => { const s = st.page.shapes[0]; s.text = s.text.replace(' and', `${t} and`) }) }, t)])
        await settle(w)
      }
      await B.keyboard.press('Escape'); await settle(w)
      const angle = await textAt(A)
      ok(angle === 'a < b1234 and cWXYZ > d' && await same(w), `both typing inside "<…>": once each ("${angle}")`)
      await byA(w, (g) => { g.shapes[0].text = 'if a<b then c>d end' })
      await openLabel(B, 'b1'); await B.evaluate(() => document.querySelector('.d-edit').setSelectionRange(7, 11))
      await compose(B, ['else'], () => byA(w, (g) => { g.shapes[0].text += '!' }))
      await B.keyboard.press('Escape'); await settle(w)
      const word = await textAt(A)
      ok(/^if a<b .*c>d end!$/.test(word) && !word.includes('then') && [...'else'].every((c) => word.slice(7).includes(c)), `a word composed over one inside "<…>" takes only that word ("${word}")`)
      // a label that is no text, from a peer: the editor still closes
      await openLabel(B, 'b1')
      await A.evaluate(() => { window.bento.store.page.shapes[0].text = 5; window.bento.sync.flush() }); await settle(w)
      await B.keyboard.press('Escape'); await frames(B)
      const closed = await editing(B) === null && await B.evaluate(() => !document.querySelector('.d-edit'))
      const turned = await B.evaluate(() => { window.bento.store.openPage('p2'); return window.bento.store.pageId })
      // (drawing such a label fails, and is caught and said in the console, as before)
      const thrown = errors.splice(0).filter((m) => !/a view failed/.test(m))
      ok(closed && turned === 'p2' && thrown.length === 0, `a label sent as a number does not jam the open editor (${JSON.stringify([closed, turned, thrown])})`)
      ok(equal === 'aaaaZZa', `a word composed after the third "a", while they put one before it, is still after that one ("${equal}")`)
      await ctx.close()
    }
    quiet()
  }
  // ─────────── AU. two people: what I type in is deleted
  if (section('AU. two people: what I type in is deleted')) {
    const { quiet, world, same, byA, docByA, settle, depthOf, toastOf, editing, openLabel, pressOn } = twoPeople()
    {
      const w = await world(), { A, B, ctx } = w
      await openLabel(B, 'b1'); await B.keyboard.press('Control+End'); await B.keyboard.type(' and my')
      const d0 = await depthOf(B)
      await byA(w, (g) => { g.shapes = g.shapes.filter((s) => s.id !== 'b1') })
      const still = await editing(B)
      const said = await toastOf(B)
      await B.keyboard.type(' words'); await B.keyboard.press('Escape'); await settle(w)
      const kept = await A.evaluate(() => window.bento.store.page.shapes.filter((s) => s.kind === 'text').map((s) => [s.text, s.x, s.y]))
      ok(still !== null && kept.length === 1 && kept[0][0] === 'one two six and my words', `the shape deleted while I type in it: the text goes on as free text, on both (${JSON.stringify([still, kept])})`)
      ok(kept[0] && near(kept[0][1], 40, 40) && near(kept[0][2], 80, 50) && /deleted/.test(said), `where the shape was, with a sentence ("${said}")`)
      ok(await depthOf(B) - d0 === 1, `one undo step (${await depthOf(B) - d0})`)
      await B.evaluate(() => window.bento.store.undo()); await settle(w)
      ok(await A.evaluate(() => window.bento.store.page.shapes.map((s) => s.id).join()) === 'b2,a1,n', 'which undo takes away, on both')

      // opened and not typed in: nothing is made of it
      await openLabel(B, 'b2')
      await byA(w, (g) => { g.shapes = g.shapes.filter((s) => s.id !== 'b2') })
      ok(await B.evaluate(() => window.bento.store.page.shapes.map((s) => s.id).join()) === 'a1,n' && await editing(B) === null && /deleted/.test(await toastOf(B)), `opened but not typed in: nothing is left behind, and it is said ("${await toastOf(B)}")`)

      // the page
      await openLabel(B, 'n'); await B.keyboard.press('Control+End'); await B.keyboard.type('ew words')
      await docByA(w, (d) => { d.pages.shift() })
      const on = await editing(B)
      await B.keyboard.type('!'); await B.keyboard.press('Escape'); await settle(w)
      const there = await A.evaluate(() => window.bento.doc.pages.map((g) => g.shapes.map((s) => s.text)))
      const inView = await B.evaluate(() => { const n = [...document.querySelectorAll('.d-world .d-item')].at(-1)?.getBoundingClientRect(); return !!n && n.x > 0 && n.y > 0 && n.right < innerWidth && n.bottom < innerHeight })
      ok(on !== null && JSON.stringify(there) === '[["other","new words!"]]' && inView && /page/.test(await toastOf(B)), `the page deleted while I type on it: the text goes on, on the page now open, in view (${JSON.stringify([there, inView, await toastOf(B)])})`)
      ok(await same(w), 'both have the same drawing')
      await ctx.close()
    }
    {
      // a comment being written on a page that is deleted
      const w = await world(), { B, ctx } = w
      await B.evaluate(() => window.bento.select(['b2'])); await pressOn(B, 'Alt+Shift+C'); await B.waitForTimeout(120)
      await B.keyboard.type('Look at')
      await docByA(w, (d) => { d.pages.shift() })
      await B.waitForTimeout(80); await B.keyboard.type(' this')
      const box = await B.evaluate(() => [document.querySelector('.d-cpop textarea')?.value ?? null, document.activeElement?.tagName, window.bento.store.pageId])
      ok(JSON.stringify(box) === '["Look at this","TEXTAREA","p2"]', `a comment half written on a page that is deleted is still being written, on the page now open (${JSON.stringify(box)})`)
      await ctx.close()
    }
    quiet()
  }
  // ─────────── AV. two people: undo
  if (section('AV. two people: undo')) {
    const { quiet, world, same, byA, settle, shapeOf, toastOf, pressOn } = twoPeople()
    {
      const w = await world(), { A, B, ctx } = w
      await pressOn(B, 'r')
      await drag(B, await toClient(B, { x: 600, y: 400 }), await toClient(B, { x: 720, y: 480 })); await settle(w)
      const id = await B.evaluate(() => window.bento.store.page.shapes.at(-1).id)
      await byA(w, (g, id) => { g.shapes.find((s) => s.id === id).fill = '#ff0000'; g.shapes.find((s) => s.id === 'a1').fill = '#00ff00' }, id)
      const has = async () => { const [a, b] = [await shapeOf(A, id), await shapeOf(A, 'a1')]; return `${a?.fill},${b?.fill}` }
      await pressOn(B, 'Control+z'); await settle(w)
      const un = await has(), said = await toastOf(B)
      await pressOn(B, 'Control+Shift+z'); await settle(w)
      const re = await has()
      ok(un === '#ff0000,#00ff00' && re === un, `I draw, they colour it and another; undo and redo leave their work (${un}; ${re})`)
      ok(/changed/.test(said), `and undo says why the shape stays ("${said}")`)
      ok(await same(w), 'both have the same drawing')
      await ctx.close()
    }
    quiet()
  }
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
