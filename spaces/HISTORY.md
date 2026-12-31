# How bento/spaces came to its first release

The working notes of its development, July to December 2026, newest first, as
they were written. Nothing here was ever released: "Unreleased" and "0.1.0" were
the names of the two halves of the log. "Fixed" means fixed before anybody had
it. What a reader gets is in [CHANGELOG.md](CHANGELOG.md).

## [Unreleased]

- **Start empty.** When spaces opens with its example, a line at the foot of the
  window says so. Start empty there leaves one empty page with the cursor in its
  title, without a question, and ⌘Z brings the example back. The command is in
  the Save menu too, and asks first when the space is yours.
- **The space's name in the bar follows a change made elsewhere:** by undo, by
  Replace from JSON, or by somebody you work with. It kept the old one.
- **Share and Save say so,** wherever the bar has room for the words, and the
  list under Share has the order and the signs of slides and dash.
- **Set a password… and Save as new space…** are the names of Encrypt with
  password… and Duplicate as new space…, as in slides and dash. The command
  search finds them by the old names too.

- **Two people can change the same line at the same moment.** When both
  formatted the same words, or one typed inside words the other had just
  formatted, the words could be there twice or the new letters end up behind
  them. Now each change is sent by itself. If both give a word a colour or a
  link, an export has the one you see on the page.
- **A picture you delete leaves the file.** It used to stay inside, unseen, and
  go out with every save and every copy you sent. Now only what the space still
  shows is written. A deleted picture stays in your own file, and in a copy from
  Invite to edit, as long as the Trash or Version history can still show it. A
  view-only copy or an export never has it. Undo still brings a picture back.
- **The recovery copy in this browser is more dependable.** When the browser had
  closed its store, or could not open it, no copy was kept until you reopened the
  space. Now one is kept again soon after. If the space is too large for a
  copy, or the device is full, you are told once.
- **After Reset access, older files of the space stay off in this browser.** A file
  you saved before the reset, or a window that was still open with it, no longer
  goes live: it tells you to open the file you saved afterwards, or to use Reset
  access there for new keys. What you wrote in it stays. An invite or a view-only
  copy from before the reset stays off in this browser, too. Another browser or
  computer does not know about the reset.
- **Two people can write on one page without losing letters.** When somebody
  else edited the page you were on, your cursor went away and what you typed
  next was lost, with no message. Now only the lines they changed are redrawn.
  Your cursor stays beside the letter it was beside, also when you both write in
  the same line, and nothing they do interrupts a word you are composing, a
  menu, a drag, a selection, a table cell or a comment.
- **If somebody deletes the line you are writing in, what you wrote stays**, as a
  new line in the same place, and you are told. If they split it, join it to
  another or move it, your cursor goes with your words.
- **Undo takes back only what you did.** ⌘Z used to take back what other people
  had written on the page since, too. What somebody else has changed since is
  left as it is, and you are told.
- **Others see you type as you type,** not only once you pause.
- **The file is about 143 KB smaller.** The app inside each space is packed more
  tightly: an empty space is 627 KB instead of 770 KB. Opening takes a little
  longer (about a tenth of a second). Spaces saved before this open
  and update as they always did.
- **After switching the interface language, a shortcut does its work once.**
  ⌥⌘N made two pages, `[` did nothing and a dropped file was imported twice,
  until the file was opened again.
- **Editing fixes found by typing into the page.** ⏎ on an empty bullet,
  numbered item or to-do now leaves the list — a nested item steps out one
  level, a top-level one becomes a paragraph — where it used to make another
  empty item. ⌘Z and ⇧⌘Z keep the caret in the block you were typing in, so you
  can carry on typing (and ⌘Y redo works after an undo). Dragging a page onto
  the empty part of the sidebar below the page list makes it a top-level page
  again, as intended, and one drag is one undo step. Reading view now ignores
  ⌘Z, ⇧⌘Z, ⌘⌥N, ⇧⌘I and ⇧⌘J too, and its find bar (⌘F) finds without
  offering Replace all, so nothing changes the space while you read; Esc in
  that find bar closes the bar and leaves you reading.
  Behind all of it: two new browser checks that type, click and drag through
  the built file the way a person does — typing and undo, every markdown
  shortcut, ⏎ and ⌫, the / menu, `[[` links, bold, italic and colour, ⌘K, ⌘F,
  dragging blocks, pages and board cards, and both kinds of table.

- **Import Word, OpenDocument, web pages and Google Docs.** *Import…* (it was
  *Import Markdown…*) now takes `.docx`, `.odt` and `.html` files and a Google
  Docs *Download → Web page (.html, zipped)* as well as Markdown — choose them
  with *Choose documents…*, or drop them anywhere on the window. Each file
  becomes a page, titled by the document's own Title (or its title, or the file
  name), with its headings, bulleted and numbered lists at their nesting,
  bold, italic, underline, strikethrough, superscript, highlight and code,
  links, tables with their header row and merged cells, quotes, code blocks,
  page breaks as dividers, and footnotes as footnotes. Pictures inside the
  document are stored in the file, downscaled as any inserted picture is, and
  a picture's caption (Word's *Caption* style) becomes its caption. Headings
  are recognised in a Word file written in any language. An empty document
  still arrives as a page you can type on.

  The whole import is **one ⌘Z**, and a report says what came across and what
  could not: review comments, equations, charts and embedded objects are left
  out and counted, a picture in a format a browser cannot show (EMF, TIFF)
  keeps its file name, and a file that could not be read is named with the
  reason.

  **Nothing is fetched and nothing runs.** A picture a document links to on
  the web arrives as a link; scripts, frames, styles and `javascript:` links
  in a web page are dropped. A file built to overwhelm whatever opens it — a
  zip bomb (one huge entry, many small ones, or entries sharing their bytes),
  a package naming paths outside itself, XML entity expansion — is refused,
  and never unpacked past what it says it holds. A web page and a
  paste of the same text make the same blocks, and no new block type or field
  is added: an older build reads an imported page like any other.

- **Paste brings structure in, and copy takes it out.** Pasting several
  paragraphs, a list or a whole document used to land as one run of text, or
  as whatever markup the browser felt like keeping. Now what you paste becomes
  real blocks — headings, paragraphs, bulleted and numbered lists with their
  nesting, to-dos with their ticks, quotes, code blocks with their language,
  dividers, tables, and bold, italic, code, strikethrough and links inside the
  text — from Google Docs, Word, Notion, GitHub and ordinary web pages, and
  from Markdown pasted as plain text. Plain text that is not Markdown becomes
  one paragraph per line; a single line pasted into a sentence still goes in
  at the caret, as it always did. ⇧⌘V (Ctrl+Shift+V) pastes as plain text:
  the lines as they are, Markdown left as typed.

  The paste splits the line at the caret and puts the blocks in between, and
  the whole paste is **one ⌘Z**. Lines pasted into a list item become items of
  that list, and a canvas card you paste into keeps its place on the canvas
  while the rest of the paste lands as new cards beside it. Pasting a web
  address over selected words turns them into a link. A pasted `[[Page]]`
  links to that page when this space has it.

  **Nothing is fetched.** A picture that lives on the web arrives as a link to
  it, never as an image the file would load when someone opens it; a picture
  embedded in what you copied is stored in the file like any inserted image.
  Scripts, frames, styles, event handlers and `javascript:` links in pasted
  html are dropped, and a paste too big to take at once stops at 2,000 blocks
  and says so.

  **Copy out.** *Copy* in a block's menu puts the block and everything nested
  in it on the clipboard three ways: as Markdown for plain-text apps, as clean
  html for word processors and mail, and as blocks another space pastes back
  exactly —
  a callout's icon and a toggle's open state included, which Markdown cannot
  carry. In reading view, dragging across several lines and pressing ⌘C
  copies them the same three ways; a selection inside one line is copied as
  the browser always copied it. Review comments never leave with them. Pasted
  blocks always get new ids, and every field is checked on the way in, as a
  file's are.

  No new block type and no new field: everything a paste makes, an older
  build already reads.

- **Page types: a Task, a Project, a Book — each page knows what it is.** Make a
  type in the new **Types** manager (in the page list's ▾, the ⌘K palette, or
  "Manage types…" on any page): give it a name, an icon and a colour, tick the
  properties it has and put them in order (drag them, or use the arrows), and
  optionally choose a template its pages start from and the page they go inside.
  Then make a page of it from the page list's ＋, from ⌘K ("new task"), or from
  the manager — or give an existing page a type from its ⋯ menu, from the
  Properties panel, or by clicking the type chip under its title. A typed page
  shows its type's properties, in the type's order, with an empty slot for each
  one it has no value for yet. **No value is ever lost:** anything the page holds
  that its type does not list waits behind "More properties", and changing or
  clearing a type, or deleting it, keeps every value on every page. Adding a
  property to a typed page adds it to the type, too.

  Views understand types: choose a type under **Pages** on any view to list
  every page of it, and a table of a type shows that type's properties as its
  columns; the view's **New Book** button makes another. "Make overview" in the manager makes a page holding a table of all
  of a type's pages, where new ones then go — like a database page. A relation
  property can point at pages of one type ("Project" → Projects). Every action
  is one undo step, and types work in shared spaces: two people adding
  different types at once both keep theirs.

  **Markdown and older versions.** A page exported on its own carries
  `type: Task` in its front matter (the Obsidian and Capacities convention), and
  a note imported with `type: Task` becomes a Task when the space has that type —
  otherwise the line is kept. An older version opens a space with types, shows
  every property on every page, keeps the types and each page's type when it
  saves, and says a view of a type is one it cannot read. Agents can use
  `bento.types()`, `putType`, `setType`, `removeType`, and `newPage`/`newIssue`
  with a type; `bento.validate()` reports pages of a type that no longer exists.
  **Also fixed:** a space's property definitions now travel with read-only copies
  and invitations, and reach everyone in a shared space — before, a copy fell
  back to the default properties, and a property one collaborator added never
  arrived for the others. Two people adding a property at the same moment both
  keep theirs.

- **Relations and rollups: properties that link pages, and figures worked out
  over the pages they link.** A **Relation** property points a page at other
  pages: pick them from a search over the space (the same search as `[[`),
  limited if you like to the pages under one page or carrying one tag, and they
  show as chips that open the page they name — in the page's header, in table
  cells, as a board's columns and in the reading view. The picker stays open
  for the next page; × or Backspace takes one off, and every pick and removal
  is one undo step. **It works both ways without being stored twice:** a page
  that others point at shows them automatically, under a name you choose
  ("Tasks" on a project for a task's "Project"), and it is read off the pages
  that point at it, so it can never disagree with them, even when several
  people edit at once.

  A **Rollup** works something out over a relation, or over its way back:
  count, count checked, percent checked (a progress bar — over a checkbox, or
  over a status, where Done counts), sum, average, minimum, maximum, earliest or
  latest date, or the unique values. It is never typed and never stored: tick a
  task's box and its project's progress moves at once. Views understand both:
  filter by "contains" a page or "is empty", sort by a rollup, group a board by
  a relation (a card linked to two projects is in both columns, and dragging it
  moves it from one to the other), and tables add the rollup and the way back as
  columns. A page that is deleted simply drops out of every relation that named
  it, and the delete warning counts those relations with its links. A page
  saved as its own space, or a space brought into another, keeps its relations
  pointing at the right pages.

  **Markdown and older versions.** A relation exports as Obsidian-style
  `[[Page]]` links, by the pages' current titles, and the way back and each
  rollup export as their worked-out text. An older version shows a relation as
  text, keeps everything when it saves, and what its text box can write back
  still reads as the same pages here. Agents can set a relation to page ids with
  `bento.setField`, which refuses an id that is not a page, and
  `bento.validate()` reports links to pages that are gone.

- **Formula properties.** Choose **Formula** in "New property" and write an
  expression over the page's other properties — `dateBetween(prop("Due"),
  today(), "days")` for *Days left*, `if({Days left} < 0, "Late", "On time")`,
  `prop("Estimate") * 2`. The editor completes property and function names as
  you type, shows the result on the page you are on as you type it, and says
  what is wrong and where, in a sentence, before anything is saved: an unknown
  property, a date where a number belongs (with the way out: `dateAdd()`,
  `dateBetween()`), a formula that would refer back to itself. Division by zero
  gives an empty value with a hint, never an error. There are the functions
  you would expect — `if`, `concat`, `length`, `contains`, `lower`, `upper`,
  `round`, `floor`, `ceil`, `abs`, `min`, `max`, `now`, `today`, `dateAdd`,
  `dateBetween`, `formatDate`, `empty`, `toNumber`, `format` — and a Notion
  formula written with `prop("…")` and these functions works as it is.

  The value is **computed, never stored**: change Due and Days left follows at
  once, on the page and in every view. A formula shows in a page's header
  (where the page has what it reads), as a column in a table, and on gallery
  cards; sort by it (numbers as numbers, dates in order), filter it with the
  conditions of what it returns ("is less than" for a number, "this week" for a
  date), and group a board by it when it returns text or a checkbox. A
  checkbox result is a tick you can read but not change. Click a formula's name
  to edit it; renaming it updates the formulas that use it. Markdown exports
  the value as text (`**Days left:** 4`), and agents read it in
  `bento.issues()`.

  **An older version opens these spaces without losing anything.** It shows
  no formula (there is no stored value to show), keeps the definition, and
  saves it back untouched; a view filtered by a formula shows everything else
  it filters by, with its "newer than this build" note.

- **Four more property types: Checkbox, URL, Email and Phone.** "New property"
  now shows every type as its icon and its name, and the four new ones work
  everywhere a property does. A **checkbox** is a real checkbox in the page's
  header, in a table cell and on a board or gallery card, and one click (or
  Space) ticks it, with one undo to put it back. Filter by "is checked" or "is
  not checked", sort by it (unticked first), or group a board by it into two
  columns, Checked and Unchecked, and drag cards between them; a workload
  grouped by it shows the same two bars. In the reading view it shows ticked or
  not at full strength, and cannot be changed. A **URL**, an **email address** and a
  **phone number** are checked as you type them: a bare `example.com` becomes
  `https://example.com`, an address that is not one is refused in place with a
  sentence saying what would be accepted, and each opens from a small mark
  beside it (in the reading view the value itself is the link). Filter them with
  contains, does not contain, is empty and is not empty.

  **Only web, mail and phone links ever open.** A `javascript:` or `data:`
  address, in any spelling, is refused when typed and shown as plain text if a
  file already holds one, and so is an address hiding invisible characters
  (such as a right-to-left override) that could make it read as somewhere it
  does not go. A phone number dials as its digits alone.

  **An older version opens these spaces without losing anything.** It shows the
  new properties as text ("true", the address as written), lets you edit every
  other property, and saves them back untouched; Markdown exports them the same
  way (`**Done:** true`). Agents get the same checks: `bento.setField` refuses a
  value of the wrong shape and `bento.validate()` reports one already in a file.

- **Links to one block, not just one page.** "Copy link to block" in a
  block's menu (or ⌥⇧L, Notion's key) copies a link that opens the page
  scrolled to that block and flashes it; pasted into a block it becomes a link,
  and pasted anywhere else it is the wikilink an Obsidian vault reads,
  `[[Page#^id]]`. In the `[[` picker, `Page#` lists the page's headings and
  `Page#^` its blocks, by their words. A link whose block was deleted still
  opens the page, and says quietly that the block is gone.

  **A block that is linked to shows how many places link to it**, in the end
  margin beside it, and the count opens the list. The page's "Linked from"
  panel groups references by the block they name, so before rewriting a
  paragraph you can see who quotes exactly that paragraph.

  **An embed can show one block** (and what is nested in it) instead of a page
  or a section — type `Page#^` in the embed picker. It is live and read-only,
  and its header jumps to the source. A page can embed one of its own blocks;
  an embed inside its own target is stopped like any other loop.

  **Obsidian's block references survive the trip both ways.** Importing a vault
  reads ` ^id` markers, `[[Note#^id]]`, `[[Note#Heading]]`, `[[#^id]]` and
  `![[Note#^id]]` into real block links and embeds, and the `^id` never stays
  behind as text (an exponent such as `E = mc ^2` stays as written); exporting
  writes them back the same way. Two notes using the same `^id` each keep their
  own.

  Nothing new is stored for a link. An embed of one block adds one optional
  key, `block`; an older build shows the whole source page there instead and
  keeps the key when it saves.

- **A Trash for pages.** Deleting a page — the page's ⋯ → **Move to Trash**,
  which used to be a permanent *Delete…* that left every link to it dead — now
  moves it, with everything under it, to a **Trash** at the foot of the page
  list (dragging a page onto that row does the same). It leaves the tree, ⌘K, ⌘F, the `[[` and embed pickers, every view and
  board, tags, the graph, backlinks, the journal, unlinked mentions, the
  Markdown and slides exports, print, a page exported as its own space and a
  reading copy; it stays in the file. A link to it is drawn struck through with
  **in Trash** after it instead of going dead, a card to it says the same, and
  an embed of it shows a placeholder rather than its content.

  The Trash panel lists each deleted page newest first — when, by whom when a
  live session knows the name, how many subpages went with it, and where it
  would go back — with search, **Restore** (under its old parent if that page is
  still in the space, otherwise at the top level), **Delete forever** and
  **Empty trash**, both of which ask first (Delete forever says how many links
  stop working). Opening a deleted page shows it read-only under a band with
  Restore beside it: nothing on it can be typed into or inserted.
  Every one of these is a single ⌘Z. Nothing is ever purged by age: the file is
  yours, so the panel says what the Trash weighs and leaves emptying it to you.

  **A sealed reading copy carries no trace of the Trash** — not the pages, not a
  picture or a footnote only they used, not even a link to one, which becomes
  its own words. The format change is one optional field on the deleted page,
  `trashed: { at, by? }`; nothing moves, so a colleague typing in a page while
  you delete it keeps every word, and an older build shows the page as an
  ordinary page in its old place and keeps the field through a save (see
  `docs/DECISIONS.md`, 2026-12-21). For agents: `bento.trash()`,
  `trashPage`, `restorePage`, `purgePage`, `emptyTrash`, and
  `outline({ trashed: true })`; `validate()` names links that point into the
  Trash.

- **Favorites, Recent and an outline — the three ways around a space people
  look for first.** Star a page from its row in the page list (the star beside
  ⋯), from the page's ⋯ menu, or with ⇧⌘F, and it appears under **Favorites**
  at the top of the page list — drag to reorder, collapse when you like, drop a
  page from the tree onto it to add one. **⌘K with nothing typed** now lists the
  pages you opened last. And a long page carries its **outline** in the margin:
  its headings, the one you are reading marked as you scroll, a click to jump.
  Where there is less room it is a slim rail that opens on hover; on a phone it
  is in the page's ⋯ menu as **Outline**.

  **Your stars and your Recent list are yours, not the file's.** They live in
  this browser, beside the panel widths and the theme, keyed to the space — a
  space you mail to someone does not carry your favorites, and theirs never
  reach you. Only page ids are kept, never titles; a page that is deleted drops
  out of the list (and comes back with ⌘Z). A space with a password or the
  identity seal keeps both lists for the open tab only and writes nothing, and
  setting a password removes what was already stored.

- **A table of contents block.** `/` → Table of contents (also under Text ▾)
  puts a live list of the page's headings in the page; it follows every edit and
  a click scrolls to the heading. In Markdown it is a list of links to GitHub's
  heading anchors under an invisible `<!-- bento:toc -->` marker, which this app
  reads back as the live block rather than a stale list; in a page exported as
  slides it becomes the agenda. A build from before this one shows the block as
  the line "Table of contents" and keeps it through a save — checked on a real
  older build, not assumed.

- **Right-click menus, and a page list you can drive from the keyboard.**
  Right-click a block and its menu opens where you clicked — the same menu
  as the block's grip, plus **Colour** (the whole block's text or background,
  in the format bar's nine colours) and **Copy link to block**. A page in the
  list gets open, new page inside, rename in place, duplicate (with its
  subpages), move to…, copy link, archive and delete; a board or gallery card
  and a table row get open, change status, copy link and delete; an empty
  spot on a canvas gets **Add a card here**, exactly where you clicked, a
  page card, or paste. Every action is one undo. **Shift+F10** or the menu key
  opens the same menus from the keyboard, under the caret, and Escape puts
  you back where you were. Over **selected text** and on a **link** in your
  writing, the browser keeps its own menu — that is where spelling
  suggestions, Look Up and "open in new tab" live — and holding **Shift**
  always gives you the browser's. On a phone, Android's long press opens the
  same menu as a bottom sheet.

  **The page list is a real tree.** It is one stop for Tab; then ↑ and ↓
  move, → opens a branch or steps into it, ← folds it or steps out, Home and
  End jump, typing a few letters finds a page, Enter opens it, **F2**
  renames it in place and Delete asks to delete it. Pages with subpages can
  be **folded** — with ←, or the arrow that appears over the page's icon —
  and the fold is yours: it is remembered in this browser, never saved into
  the file. Screen readers hear the list as a tree with levels, "3 of 7",
  expanded or collapsed and the page you are on; the page itself is a main
  region named after its title, to-do checkboxes are named, a page's
  unresolved-comment count is read as a sentence rather than fused onto its
  title, and the icons inside buttons are no longer announced as unnamed
  images. **Nothing in the file format changed.**

- **Select blocks, then act on all of them at once.** Press Esc in a block to
  select it, and Esc again to let go. ↑ and ↓ move the selection, Shift+↑/↓ or
  a shift-click select a run of blocks, a drag that starts in the page margin
  draws a box that selects every block it touches, and ⌘A pressed twice in a
  block selects the whole page. A selection is drawn the way slides draws one —
  a blue tint and outline, never confused with highlighted text — and a screen
  reader hears "3 blocks selected". Enter puts the caret back in the first
  block; a click into text ends the selection.

  Then: ⌫ deletes the blocks, ⌘D duplicates them, ⌘⇧↑/↓ moves them past their
  neighbour, Tab and Shift+Tab nest and un-nest them, and ⌘C or ⌘X copies them
  as Markdown (with plain formatted text for apps that take it). The grip menu
  of a selected block acts on the whole selection, including its row of block
  types. A block carries what is nested inside it everywhere it goes, and
  every one of these is a single ⌘Z.

- **Keyboard moves for the block you are typing in.** ⌘⇧↑/↓ moves it (the
  caret stays where it was), ⌘D duplicates it, and ⌘⌥0–8 turns it — or a
  selection — into text, heading 1–3, to-do, bullet, numbered, toggle or code:
  Notion's keys, so hands that know them need nothing new (Ctrl+Alt on Windows
  and Linux, where a chord that types a character, such as AltGr+7 for `{`, is
  left alone). The shortcut sheet (?) lists them all, and the block menu shows
  them beside Move up, Move down and Duplicate.

  Shift+Tab on a selection that sits in the middle of a list moves it out to
  just after its old parent's items rather than adopting the items below it,
  so no block you did not select changes its nesting. Nothing here is a format
  change: a selection is never saved, and every operation writes the same
  fields an older build already reads.

- **Columns: blocks side by side.** Drag a block by its handle onto the left
  or right edge of another and the two become columns — a blue line on that
  edge shows where it will land. Drop onto the edge of a block that is already
  in a column and it becomes a new column beside it, up to five. `/columns` (or
  Text ▾ in the bar) makes a layout of two, three or four empty columns, and
  turns the line you typed it on into the first thing in column one. Drag the
  gap between two columns to make one wider; click the gap for *Add a column*,
  *Make the columns even*, *Unwrap the columns* and *Delete the columns*.
  Dragging the last block out of a column takes the empty column away, and a
  layout left with one column turns back into plain blocks. Each of these is
  one step for ⌘Z.

  Inside a column the keys stay put: ↑ ↓ ← → walk on into the next column,
  Tab nests a line under the one above it in the same column, ⇧⇥ never moves a
  line out (it says so), and ⌫ never merges a line into the column beside it —
  on a column's only, empty line it removes that column. Below a layout, Tab
  does not slip a line in beside the columns (it says to drag it into one),
  and ⌫ at the start of the next line never pulls it up into the last column.
  Click the gap's options for *Add a block below* when a layout ends the page.
  On a phone the columns
  stack, column one first; reading view, embeds and print keep them side by
  side where they fit. Markdown carries them as Pandoc fenced divs —
  `::: columns`, then `::: column` (or `::: {.column width="40%"}` when the
  widths differ) for each, closed by `:::` — and a deck made from the page puts
  them side by side on one slide.

  **The format gains two block types, `columns` and `column`**, and a `weight`
  on each column for its width. Everything inside a column is an ordinary
  block, so search, links, comments and collaboration treat it like any other;
  two people typing in two columns at once both keep their words. A space
  saved with columns and opened in an **older version** shows every block,
  in order — column one's, then column two's — with an empty line where each
  column began, and saving it there keeps the columns intact for the next
  version that can draw them.

- **A line indented with Tab stays inside its box.** Tab under a paragraph in
  a callout used to draw the line outside the callout; it is now drawn in
  place, where it was typed.

- **Toggle headings, and folding any section.** Two folds, for two different
  people.

  A **toggle heading** is the author's: Heading 1, 2 or 3 with a twist in front
  of it that folds everything nested under it, like a toggle. Make one from the
  `/` menu or Text ▾ (Toggle heading 1–3), from Turn into, or by typing `> `
  then `# ` on an empty line (`## ` and `### ` for the smaller ones). Turning an
  existing heading into a toggle heading takes its section with it — every
  block up to the next heading of the same level moves inside — so "make this
  part collapsible" is one step. Whether it starts open or shut is saved in the
  file, is one undo step, and is the same for everyone in a live session.

  **Folding a section** is the reader's: hover any heading and a chevron in the
  margin folds everything after it up to the next heading of the same or a
  higher level, as in Obsidian. A line under the heading says how much is
  folded and opens it again. This is a view of the page, not an edit: it is
  kept for you, per space and page, on this computer, survives a reload, never
  goes into the file, never marks it unsaved, and never folds anything for the
  person editing beside you. The page's ⋯ menu has **Fold all sections** and
  **Unfold all sections**; on a phone a heading's block menu folds it.

  **⌘⏎** folds or opens whatever holds the caret: the section of a heading, or
  a toggle or toggle heading. **⌘F** opens any fold a hit is inside, and a
  link to a block inside a folded section opens it and scrolls to the block.
  Printing shows everything — paper has no chevron.

  ⏎ around a fold now lands where you can see it: inside an open toggle or
  toggle heading as its first line, and after the whole body of a shut one. ⏎
  at the end of a folded heading unfolds it and starts the line right under
  it, and ⏎ at the start of a heading or a toggle opens an empty line above
  it instead of moving its words. (A shut toggle's new line used to land
  between the toggle and its body, which drew the body outside the toggle.)

  In Markdown a toggle heading is a `<details>` whose summary is the heading,
  `<summary><h2>…</h2></summary>`, which GitHub and Obsidian draw collapsible;
  it comes back as the same toggle heading, and GitHub's own collapsible
  sections in that spelling import as toggle headings. In a deck it is its
  heading and its content. A file with toggle headings opened in an older
  version shows each one as an ordinary heading with its content under it,
  and keeps the fold through a save there (checked against the previous
  build).

- **Diagrams, written in Mermaid and drawn in the page.** Insert ▸ Diagram (or
  `/diagram`, or ```` ```mermaid ```` and a space) adds a flowchart. Click it to
  edit its Mermaid source in a monospace box above the drawing, which redraws a
  moment after you stop typing; press Escape or Done, or click away, to close
  it. Backspace in an emptied source turns the block back into a paragraph,
  and a diagram turned into a code block keeps one line per line. A half-typed line never blanks the picture: the last drawing that worked
  stays, dimmed, and the line that could not be read is named under the
  source. The reading view, print and a sealed copy show only the drawing, in
  the reader's light or dark theme and the page's design; colours set in the
  source (`style A fill:#…`) are kept, with label ink chosen to read on them.

  Flowcharts are what is drawn — `flowchart`/`graph` in any direction, the
  node shapes, edge labels, dotted and thick links, subgraphs and `style`
  colours. Another kind of Mermaid diagram (a sequence diagram, a pie) is kept
  exactly as written and shown as its source with a note, never as a broken
  picture; text that does not start like a diagram yet says how to start one.

  **The source is the block's text**, so two people typing into one diagram at
  once merge like two people typing in one paragraph, and one typing run is
  one undo. **A Markdown export writes it as a ```` ```mermaid ```` fence**,
  which GitHub and Obsidian draw, and importing one brings it back as a
  diagram. **Exported to a bento/slides deck, a diagram is real slides
  shapes, text and connectors** — every node can be moved and restyled there,
  and the arrows stay attached — rather than a picture of a diagram.

  **Older builds lose nothing.** A build that predates diagrams shows the
  source as text, one statement to a line, and saves the block back unchanged
  — checked against a build of the previous main, not asserted.

- **Maths: equations, and formulas in a line.** Type `$$ ` on an empty line,
  or pick **Equation** from `/` or the Code menu, and write TeX: the formula
  draws above the source as you type. ⏎ moves on to the next line and ⇧⏎ adds a
  line for a multi-line formula. Click a formula to edit it again; on paper, in
  the reading view and in a sealed copy only the formula shows. In any line,
  `$x^2$` becomes the formula the moment you type its closing `$`, and ⇧⌘E turns
  selected words into one; click it to edit its TeX. "It costs $5 and $10"
  stays prose. Typst (`typst:` first) and chemistry (`\ce{…}`) work too — the
  same engine bento/slides uses, built into the file, with nothing fetched.
  A formula with a mistake shows its source and says what is wrong instead of
  vanishing, and so does one that asks for an absurd size (`\hspace{3000em}`)
  rather than stretching the page sideways. Markdown carries both ways:
  `$$…$$` blocks and `$…$`, as
  Obsidian and GitHub write them, and a page sent to bento/slides keeps its
  formulas. An older copy of the app shows an equation as its TeX source, and
  saving there keeps it.

- **Leaving Notion is one drag.** Drop a Notion "Markdown & CSV" export on the
  window — the .zip exactly as it downloaded, or its unzipped folder — and it
  arrives as pages. The 32-character ids come off every name; a page and the
  folder of its children become one page with its subpages under it; links
  between pages (Notion writes them as relative, %20-encoded paths) become
  real page links; images inside the export are embedded like any other
  imported image, and other attachments (a PDF, a recording) are named in the
  text and in the report rather than carried. **A database arrives as a database:** its CSV becomes a page
  holding a table view, with one page per row carrying the row's values as
  typed properties — a "Status" column lands on the tracker's own Status (so
  "In progress" is In progress), dates are dates (a date range gets a start
  and an end field), numbers are numbers, checkboxes and multi-selects keep
  their options, and the rows keep the CSV's order. A plain CSV dropped on its
  own becomes a database the same way.

  The .zip is opened by the file itself — no network, no library — and it is
  opened warily: names that point outside the export, password-protected
  entries and anything that expands far past its size (a "zip bomb") are left
  out, along with caps on the number of files and the total size.

- **Obsidian properties become fields.** Imported frontmatter is no longer
  only kept as a folded block: a key whose type is not in doubt becomes a
  property on the page — a key with a few values used across many notes (a
  status) becomes a select, dates become dates, numbers numbers, lists labels;
  a key that is a number in one note and a word in another stays text.
  `aliases` become the page's aliases (and `[[links]]` by alias inside the
  same vault now resolve), and `tags` become #tags in the page. Whatever
  cannot be mapped — nested values, Obsidian's own settings like
  `cssclasses` — stays in the folded block exactly as written, so nothing is
  lost. Relative `[text](other.md)` links between notes become page links too.

- **An import report that says what happened.** After any Markdown, Notion or
  CSV import: how many pages, databases and resolved links arrived, which
  `[[links]]` named notes that were not in the import (by name), which files
  were not imported and why, and which new fields were added. One ⌘Z still
  takes the whole import back — pages, values and the fields it added.

  Nothing new enters the file format: an imported space is pages, `prop` and
  `view` blocks, `doc.fields` and page aliases, all of which earlier builds
  already read.

- **Present a page.** ⌥⌘P (or F5, or the Present pill beside Reading view, or
  Present in a page's ⋯ menu) turns the page into a fullscreen talk, from the
  same file, offline. The page splits where "Export page as slides…" splits it
  — every `h1` and `h2` opens a slide, a divider opens one with no title — and
  each slide is the page's REAL blocks in the page's own design, scaled to a
  16:9 stage: a board is a board, a toggle a toggle, a table a table. A section
  too long for one slide is shrunk to fit, and past a floor it scrolls rather
  than cutting anything off. Toggles start folded and → opens them in place
  before moving on.

  → , Space, a click or a swipe go forward; ← back; Home and End; type a number
  and ↵ to jump. **L** is a laser pointer, **T** a running clock (click it to
  reset), **B** and **W** a black or white room. The counter and progress bar
  leave when the pointer is still. Esc ends the show at the same place in the
  page. A sealed reading copy presents too, and reduced motion turns the slide
  fade off.

  **Follow the presenter.** In a live session, everyone else sees "Ana is
  presenting" with a Follow button, and their show then moves when the
  presenter's does, toggles the presenter opens included — on their own copy
  of the page, so nothing streams but a slide number. A key of their own lets them look around; one click follows
  again.

  Presenting writes nothing: no field, no block type, no setting. A file that
  has been presented is byte for byte the file it was, so every older build
  opens it unchanged.

- **A page out as a web page, a page out as Word, and a board out as a
  picture.** Save ▾ has two new exports beside Markdown. **Export page as
  HTML…** writes one standalone `.html` file of the page — and, if you ask, the
  pages nested under it, with a contents list — in the page's own design, its
  pictures inside the file, and links between the exported pages turned into
  links within the file. It opens anywhere, follows a reader's dark mode on
  screen, and prints on white. **Export page as Word (.docx)…** writes a real
  Word document: Heading 1–3 that the navigation pane finds, bulleted and
  numbered lists that nest and restart, Word footnotes, a table whose header
  row repeats on every page, pictures, code in a monospace box, quotes, callouts
  that say their kind in words, to-dos as ☐ and ☑. Nothing new is added to the
  file you download for either: both are written in the browser, offline.

  On a board, a gallery, a calendar, a timeline, a workload chart, a progress
  chart, a canvas or a table, the ⋯ menu now has **Export as PNG** and **Export
  as SVG**. The picture holds the WHOLE board, every lane, including the ones
  you would have to scroll to on screen, at twice the size for a sharp print. A
  timeline or a chart comes out as real vectors a design tool can edit; a board
  comes out as the board, without the month arrows or buttons that would do
  nothing on paper. Boards, charts and canvases also come across as pictures
  in the two page exports; in the web page a board wider than the page keeps
  its own size and scrolls sideways, as it does here, and is fitted to the
  paper when printed. Every exported file is named after its page, in the
  page's own script.

  What the exports will not do, on purpose. The web page carries **no script at
  all** and a policy that forbids one, every word in it is escaped text, and a
  link goes only to the web, to mail, or to another exported page — a
  `javascript:` link keeps its words and loses the link. Nothing in either file
  reaches the network: a picture that lives on the web is named, not fetched.
  And exporting changes nothing in your space — no undo step, nothing to sync.

- **A command palette for everything: ⇧⌘P.** Every command the app has, by
  name, from the keyboard: insert any block, turn the block you are in into
  another type, move, duplicate or delete it; new page, page inside, duplicate
  page, move page to…, rename, archive, design and width; every row of Save ▾
  (save a copy, export, password, version history, import); the page list,
  properties, reading view, dark mode and the graph; go to a page, back and
  forward, today's journal; find and replace; the shortcut sheet and About.
  Type a few letters of a name — `h2`, `tdm`, `dup page` — and the letters that
  matched are marked; ⏎ runs it, Esc closes it and puts the caret back exactly
  where it was. Each shortcut is shown at the end of its row, so the palette
  teaches the keys as you use it.

  Typing `>` at the start of ⌘K's search switches it to commands, as in VS Code,
  and deleting the `>` goes back to searching pages. With nothing typed, the
  commands you used last come first. That list lives in this browser only —
  it is never written into the space, so a file you send does not carry it.

  Nothing that edits runs where editing is off: in reading view, a reading copy
  or a read-only file those commands are left out of the list, and if you type
  one's name it shows dimmed with the reason rather than doing nothing silently.
  Go to page…, Move page to… and Language take one more step in the same box
  (Backspace on an empty query steps back). Every command is one undo step. The
  palette is a combobox over a list for screen readers, announces how many
  commands matched, and at phone width fills the column with finger-sized rows.
  The `?` sheet lists ⇧⌘P and opens the palette from its own button.

  The palette's Back stays inside the space: on the page the file opened on it
  is off, because the step before that is whatever page you opened the file
  from, and leaving would take unsaved work with it. Going back to that first
  page — from the palette or the browser's own Back — now shows it again;
  before, the address changed and the page you had left stayed on screen.

  Rebinding the keys is the next step; the registry the palette reads
  (`spaces/src/commands.ts`) is the list a key map will be built from.

- **Mention a date, a person or a page with `@`.** Type `@` in any line and a
  picker offers dates, the people the space knows and its pages, filtered as
  you type. Dates are understood the way you would say them — `tom`, `fri 3pm`,
  `next monday`, `dec 24`, `in 3 days`, `24.12.`, ISO — in your own language as
  well as English (`morgen`, `demain 14h30`, `来週の月曜日`, `下周五`, …).
  A date shows as **Tomorrow**, **Friday**, **3 days ago** in your language,
  with the full date on hover; clicking it opens that day's journal entry,
  made only when you click. A person shows with their coloured initial, and
  clicking them lists the pages that mention them and the ones assigned to
  them. A page mention is an ordinary page link, exactly what `[[` makes.
  Copy, cut and paste carry a mention, and a letter typed against one never
  breaks it. Words typed after an `@` that were not meant as a mention ("meet me @ home")
  stay in the line.

  **Reminders.** Add `remind` (`@tomorrow 9am remind`) and the date carries a
  reminder. While the file is open, a reminder that comes due shows a notice
  you can open or dismiss, once; a system notification too, but only if you
  turn that on from **Upcoming…** — nothing asks for permission on its own.
  There is no server, so reminders ring only while the file is open in a
  browser, and the app says so where you set them. A reminder missed while the
  file was closed rings when you next open it, if that is within a week; older
  ones stay in the file as dates but do not ring, so a file someone mails you
  does not greet you with its whole past. Which reminders you have already
  seen is kept in this browser, never in the file; for a password-protected
  space only the time you last left it is kept, and a system notification says
  that a reminder is due without quoting the space. Left open overnight, the
  chips relabel themselves: yesterday's **Tomorrow** reads **Today**.

  **Upcoming.** Today's journal entry lists what is due and coming up this
  week, every journal entry lists the lines anywhere in the space that mention
  its day, and **Upcoming…** in the journal's date strip lists the next two
  weeks and this week's reminders.

  **What is in the file is text**: `@2026-12-24`, `@2026-12-24 09:00`,
  `⏰@2026-12-24 09:00` for a reminder, and `@Ana`. A build from before this
  release shows exactly those words and keeps them through an edit and a save —
  checked against a shell built from the previous main, not assumed. Times are
  wall-clock: nine o'clock is nine o'clock wherever the file is opened. In
  Markdown a date leaves as `[[2026-12-24]]` — the journal's own title and
  Obsidian's daily note — and a person as `@Ana`.

- **Two pages side by side.** ⌘-click (Ctrl-click on Windows and Linux) or
  middle-click any page link — in the prose, the page list, a breadcrumb, a
  backlink, a card — and it opens beside the page you are on; the page list's
  ⋯ menu has **Open to the side**, and **⌘\\** splits the page in view (press
  it again to go back to one). Each pane is the whole editor on its page: type
  in either, and the same page open in both stays in step as you write. Drag
  the divider to share the width (or focus it and use the arrow keys;
  double-click resets it), **⌥⌘← / →** moves between the panes, and the ×
  in a pane's header closes it. The pane you are in is the one the properties
  panel, find, ⌘K, the page list's highlight and what collaborators see of
  you follow; ⌘Z puts an edit back in the pane it was made in.

  On a phone — or a window with both side panels open, too narrow for two
  readable columns — the second page opens as a full-screen peek with **Back**
  at the top; the phone's own back gesture closes it too. In ⌘K, ⌘↵ (or a
  ⌘-click) opens a result to the side.

  **The layout is yours, not the file's.** It is remembered per space in this
  browser, as the panel widths are, so reopening the space puts the same two
  pages back; it is never written into the document, so nobody you send the
  file to opens it split. Only page ids are kept, and a password-protected or
  sealed space keeps the layout in memory and stores nothing at all.

- **A space of thousands of pages stays quick to write in.**
  Typing used to slow down with the size of the whole space, not the page in
  front of you: every keystroke re-read every page to keep the backlinks
  current. Now a keystroke checks only the page it lands on, and the rest of
  the space is re-read only when something it depends on actually changed (a
  link typed or removed, a block added). Measured on a 5,000-page space, a
  keystroke in a 2,000-block page went from about 116 ms to 18.

  **The page list draws only the rows you can see.** From 400 pages up, the
  sidebar keeps its full height and its scrollbar, and draws just the part in
  view. It still tells a screen reader how long the whole list is, and the row
  that has focus stays put, however far the list scrolls. Switching pages in a
  5,000-page space went from about 1.3 seconds to about half a second.

  **The graph opens right away on a big space.** It used to compare every page
  with every other page before drawing anything: about a minute of a frozen
  window at 5,000 pages. Far-away pages are now pushed on as a group, the
  layout runs between frames while the graph says what it is doing, and the
  picture arrives in about ten seconds at that size. Spaces under 600 pages
  lay out exactly as before.

  Also: undo in a very large space takes back the step you just made (it could
  take back the one before it); dropping a page below the list makes one undo
  step, not one per time the list had been drawn; and opening a page and the
  "Unlinked mentions" search skip work they did not need. Nothing about the
  file changes.

- **A timeline and a workload chart, as view layouts.** The one layout control
  cycles through two more shapes. `gantt` draws a bar per page from its start
  date to its due date, with today marked and overdue work outlined; `workload`
  adds up the estimates per assignee and draws a bar chart. Both read the view's
  existing `source`, `filter`, `sort` and `groupBy`, so "the workload for this
  project, open only" is expressible with no key of its own.

  **They are layouts and not a new `chart` block**, and that choice is argued in
  `spaces/src/gantt.ts` because every chart this app grows will inherit it. The
  measurable half: a shell built from the previous release, shown a view block
  with `layout:"gantt"`, renders a BOARD of the same pages, keeps the key
  through a save, and keeps the new `start` values too — checked against a real
  build, not asserted. A `chart` block would have fallen to the unknown-type
  path and drawn one line of text where a schedule was.

- **A `start` date field.** The tracker shipped with `Due` and nothing else,
  which is enough for a deadline and not for a bar. It is optional and appears
  when set, like `Due` and `Labels` — but it has a consequence worth stating:
  every issue in every file already written has a due date and NO start, so
  absent-start is the whole installed base rather than an edge case. Those draw
  as a **milestone diamond** at the due date — a date with no duration, which is
  what the file actually says — not as a zero-width bar.

- **What the pictures refuse to do quietly.** A chart is a picture of numbers
  out of a file somebody mailed you, so each wrong-data case is decided and
  asserted rather than left to arithmetic: a due date before the start is drawn
  between the two dates that are really there and FLAGGED, never silently
  swapped; a malformed date is an absent date; a negative or non-numeric
  estimate is excluded from the sum and counted, because a −3 absorbed into a
  bar makes somebody look lighter than the work they hold; and a 10,000-page
  view draws a capped, ordered chart that says how many it did not draw. Every
  date is compared as an integer day number computed arithmetically, with no
  `Date` involved, so the answer is the same in Kiritimati and in Niue.

  Both charts print, and both survive into the file-manager thumbnail: colour
  and geometry travel as presentation attributes inside the SVG rather than in
  `styles.css`, which the still's own stylesheet is not.
- **`#tag` in the prose, and everything that follows from it.** Type `#recipe`
  in a sentence and it renders as a clickable chip; the chip opens a tag sheet
  listing every page carrying it. Tags reach ⌘K (a query starting with `#`
  lists tags and how much of the space each covers), a view's **source** (a
  base can be "everything tagged #recipe", chosen from the Pages · button),
  and the graph (two pages sharing a tag draw an edge, capped at eight pages
  per tag — past that a tag is a category, not a relationship).

  **A tag is stored exactly once, in the words.** There is no `page.tags`
  array and there must not be one: the index is derived from `html` every time
  something asks, the same way backlinks already are, so it can never disagree
  with what is written. The consequence worth having is that this costs the
  FILE nothing — measured against a build of the previous release, a tagged
  paragraph renders there as ordinary prose, byte-identical, with no chip and
  no lost text.

  `#project/bento` is one **nested** tag, and it counts under `#project` too —
  settled now rather than later, because reading it as the flat tag `project`
  first would silently change the meaning of text already in files when
  nesting arrived. The tag sheet walks up and down that hierarchy.

  What is deliberately NOT a tag, each one tested by running the parser:
  `# Title` (a Markdown heading — a tag has no space after the hash), `#42`
  and `#404` (issue numbers), `#fff` and `#f7a600` (CSS colours), `C#` and
  `a#b` (a hash inside a word), a `#` in `<code>`, a URL fragment such as
  `https://x.example/p#top`, and this app's own `#p/` page links.

- **A view whose source this build cannot read now says so.** `unknownSourceKeys`
  existed and nothing called it, so a view selecting its pages in a way the
  build does not understand silently fell back to the backlog and showed a
  different set of pages while its header still named the source. It shows a
  line now, the way an unreadable filter already did. Known limitation, stated
  because it cannot be fixed retroactively: builds shipped before this one
  still degrade silently, so a view sourced on a tag reads as Issues there.
- **The table sorts and edits again.** A rebase duplicated the whole
  `layout === 'table'` branch in the renderer. Both copies compiled, and the
  first one returned — so the second, the one carrying click-to-sort headers
  and edit-in-place cells, was unreachable from the moment covers and the
  gallery landed. The table still drew, so nothing looked broken; it was
  simply read-only and unsortable. Measured in the built shell before the fix:
  0 header buttons, 0 cell buttons, no sort attribute anywhere. After: 2 and 6,
  and clicking a column header actually reorders the rows.

- **The whole gallery card is the target, and a long title stops inflating its
  row.** In a shelf of covers the picture is what you point at, so the title's
  link now stretches over the card rather than the card holding a second one —
  one link, one accessible name. And the two-line clamp on card titles was
  written but never in effect: `.sp-gcard .sp-issue-title` loses on specificity
  to `.sp-page a.sp-issue-title`, so `display: -webkit-box` never applied and
  `-webkit-line-clamp` sat inert. Measured in the built shell: computed display
  `block` and a long title rendering four lines with nothing clipped. It clamps
  to two now.

- **A layout out of a file cannot reach `Object.prototype`.** `layout` is a free
  string in a view block, and the renderer picked the button's word out of an
  object literal by it, guarded by truthiness — but `WORD['toString']` is a
  native function, and truthy. A page hand-authored with `layout:"toString"`
  rendered its layout button as `function toString() { [native code] }`. The
  cycle was written twice, once for what a click stores and once for what the
  button says; the guard had been added to the first copy only, and its comment
  asserted the label was safe while the label came from the second. One
  `nextLayout` in `fields.ts` now, called by both.

- **Every displayed word reaches the catalogs.** The view layout button read
  English in all eight languages: it was written `t(LAYOUT_WORD[here])`, and the
  extractor sweeps LITERALS, so no catalog ever learned the strings existed —
  while the coverage figure said 100%, because it counts what it swept.
  "Board", "List" and "Show as a list" were sitting translated in the catalogs
  and being dropped. The same shape hid five of the six property-type names
  (Select, Number, Date, Person, Labels), which were in no catalog at all. Both
  now choose their words at the call site, and a rig check fails on any `t()`
  that reads a map the extractor cannot see.

- **Page covers, and a gallery to show them off.** A page can carry a picture
  across the top of it — chosen in the properties panel beside the icon, and
  the page's own icon rides up over its lower edge. A view has a fourth shape
  in the layout cycle: **Gallery**, a grid of cards showing each page's cover,
  its title and the values it carries. That is the shape that makes a reading
  list or a film log look like one rather than like a backlog.

  **A cover is never a URL.** `asset:` or `data:` only, for the same reason a
  page icon is one emoji and never an address: opening a document must not
  touch the network. A file that arrives carrying a remote cover keeps the
  field and shows no picture, and the validator says so. Covers go through the
  same pipeline an image block does — downscaled before they travel, stored
  once however many pages use them, the same question asked above 4MB.

  Additive: absent on every page written before this, and a card with no cover
  gets a tinted panel of its own carrying the page's icon.

- **A graph view.** ⋯ → *Graph* draws the space as its pages and the links
  between them: every non-archived page is a node, sized by how connected it
  is, joined by an edge for every `[[wikilink]]` and for every parent/child
  pair in the page tree. Hovering a page lights it and its neighbours and dims
  the rest; clicking one opens it. Scroll to zoom, drag to pan, drag a page to
  move it, *Fit* to reframe.

  **It is a drawing, not a new index.** `buildIndex` has always computed
  `backlinks` — target page → the blocks pointing at it — and the page tree has
  always known its parents. Nothing here is stored in the document: no layout,
  no positions, no second answer to "what links to this page". The picture is
  derived when you open it and thrown away when you close it, so it can never
  go stale and never costs a saved byte.

  **No library.** The force simulation is about eighty lines, written out
  rather than imported: this app ships as one HTML file and every byte is paid
  on every open. The whole feature costs **7.2 KB** of compressed shell.

  **The layout is computed once and is reproducible.** Starting positions come
  from a golden-angle spiral rather than `Math.random`, so the same space draws
  the same picture every time you open it. The animation is an interpolation
  from that spiral toward the settled answer, which is why the camera never
  jitters — it is framed once, against final positions. Once the reveal has
  played there is no timer and no animation frame: a graph on screen costs
  nothing until you touch it.

  **Reduced motion is honoured**, by the rule bento/slides already set: the
  localStorage preference over the OS `prefers-reduced-motion`, never the
  document. With it on there is no reveal — the settled picture is simply
  drawn.

  **Measured, on a synthetic space of 213 pages and 328 links:** 28 ms to open
  (27 ms of it layout), and 0.35 ms to repaint a frame. At 513 pages and 739
  links: 182 ms to open, still under half a millisecond a frame. Labels are
  offered most-connected-first and placed only where they do not collide, so a
  small space labels every page and a large one labels its hubs, and zooming in
  reveals more.

- **A dark interface.** About → Appearance offers *Match my system*, *Light* or
  *Dark*, follows the OS by default, and tracks it live if the OS flips while
  the file is open.

  **The theme is yours, not the file's.** It lives in this browser
  (localStorage), exactly as the interface language already does — send someone
  a space and they read it in their own theme, in their own room. Nothing about
  it is written into the document, so the same bytes come back whoever last
  looked at them.

  **Dark covers the whole window, including the page you are reading.** That is
  deliberately not what bento/slides does, where a slide keeps the background
  its author chose. A space has no such page: the toolbar, the page list and
  the column are one surface with hairlines between them, and a white reading
  column inside a dark window would be a white rectangle over most of the
  screen. The colours the document itself carries — the nine text and highlight
  colours, and the five callout tones — keep their NAMES and change their
  values with the ground, because "red" measured against white is a smudge
  against near-black. Measured: every one of them, plus body text, muted text,
  code, tables and callout labels, clears WCAG AA in both themes.

  **A picture now sits on a white card of its own, in both themes.** A
  screenshot or diagram exported with a transparent background used to be a
  shape floating in nothing; black-on-transparent artwork disappeared entirely
  on a dark ground.

  **Paper stays light**, and a file-manager thumbnail still shows the
  document's own colours: neither of those has a reader to have a preference.
- **A new space opens showing what it can actually do.** The starter space was
  written once and left, and about half of what shipped since had never appeared
  in it: no table, no clip, no link card, no comment, no calculating line, no
  daily notes, no colour, nothing about page width, exporting a page, importing
  a space, or the properties panel — and its limits page still said live
  collaboration was coming, months after it arrived.

  It is eight pages now, and each one demonstrates the thing it describes rather
  than describing it. The page about tables holds one, with a link in a cell that
  really does turn up in the linked page's backlinks. The page about pictures
  holds an embedded drawing and a clip you can press play on. The page about
  archiving *is* the archived page — out of the sidebar, found by typing ⌘K, and
  named on the limits page because sending someone the file sends them that too.
  There is a comment thread with a reply on it, waiting in the margin. The
  Journal page is where ⌘⇧J puts today.

  **The limits page says what is true now.** Live collaboration exists, so it
  explains it — including the awkward part, which is that a session is a room
  whose keys live in the file: whoever holds a copy holds the room, and rotating
  the keys is what revocation looks like when there are no accounts.

  The demonstration pages are meant to be deleted, and say so.

- **Fixed: a link in a table cell could be a link to nowhere in the backlinks.**
  A table written by hand — by an agent, or in a file somebody edited — carried
  its cells but not the readable fallback the rest of the app reads, so a link
  inside one worked when clicked and appeared in no page's "Linked from". Tables
  made in the editor were never affected. Found by writing a starter space that
  claims the feature and watching the claim fail.

- **Fixed: `validate()` asked audio clips for their pixel size.** Every
  correctly-authored audio block was told it had no intrinsic width and height —
  numbers an audio player does not have. A validator that is wrong about good
  documents is a validator agents learn to ignore.

- **A properties panel, on the right.** One place that answers "what can I
  change about this thing". The block the caret is in gets its own settings —
  a table's rows, columns and header row; a code block's language; a callout's
  tone and mark; an image's width and alt text; a clip's poster, loop, mute and
  controls; every field of a link card — and the page underneath it gets its
  icon, its width, whether it is archived, and what is actually in it. Sections
  collapse and remember whether you left them open, the way slides' panel does.

  **It starts closed, and while it is closed it costs the page nothing.** The
  column you read in is the same width with the panel there as without it —
  measured at 1280px and at 2560px, and pinned by the model rig. Open it from
  the chevron on its edge or with `]`; it remembers what you chose. On a narrow
  screen it is an overlay reached from ⋯, never a third column.

  Nothing was taken away to make room for it: the language chip on a code
  block, the mark on a callout and the tools on an image are all still there.
- **A formatting toolbar, over the text you selected.** Select any words and a
  small bar appears above them: bold, italic, underline, strikethrough, inline
  code, highlight, colour, link, and clear formatting. Before this the only
  formatting a space had was ⌘B, ⌘I and ⌘U — which you had to already know
  about — and there was no strikethrough, no inline code, no link and no
  highlight at all.

  Shortcuts come with it: ⇧⌘S strikethrough, ⌘E inline code, ⇧⌘H highlight,
  and ⌘K makes a link out of whatever is selected (with nothing selected it
  still opens search, as before). On a phone or tablet the same buttons dock to
  the bottom of the screen instead of floating over the words, where they would
  fight the selection handles and the system Copy menu. The bar never appears in
  reading view, in a read-only file, or on paper.

- **Text and background colour**, in the palette shape Notion uses: nine
  colours, each usable as the ink or as the band behind the words. Not a colour
  picker — a fixed set means the colours can be chosen to stay readable on the
  page and on a printout, and it means the file never carries a stylesheet of
  its own. Colour prints, deliberately: unlike a callout, which keeps its box
  and its name on paper, a coloured phrase has no second cue, so dropping the
  colour would silently drop the distinction the writer drew.

- **Formatting now has one spelling.** Marks are stored in a fixed nesting
  order and adjacent runs of the same mark are merged, so the same visible
  sentence is always the same bytes — which keeps diffs honest and will keep
  collaborative merges from fighting over text nobody changed. Un-formatting
  part of a formatted run now splits it correctly, which the old ⌘B could not
  do: it handed the job to the browser, whose markup this format does not
  accept.

- **Markdown export no longer drops formatting.** Underline, highlight,
  subscript, superscript and colour were exported as plain text; every mark now
  round-trips, and re-importing the exported file gives back what you had.
  Highlights use `==this==`, which Obsidian and Pandoc both read.

- **Wide screens get wide pages.** The column grows with the window instead of
  sitting at a fixed 720px, and "Use this width for every page" in the page
  menu makes your choice stick across the whole space. It is remembered for
  your screen, not written into the file — someone opening the same space on a
  laptop is unaffected.

- **Tables.** A real table block: `/` → Table, then type. Tab walks the cells
  and appends a row when it runs off the end; rows and columns are added and
  removed from the bar above the table, column widths drag, and the header row
  can be turned off. Cells hold ordinary rich text, so a cell can be bold, hold
  code, or link to another page — and a link in a cell shows up in that page's
  backlinks like any other.

  It exports as a GitHub pipe table, alignment included, and a Markdown file
  you import now becomes a table instead of being kept as text. Older builds of
  bento/spaces show the table's contents as a line of text rather than nothing
  at all, so a space with tables in it is still readable in a copy of the app
  that predates them.

  What this is NOT is a spreadsheet: no formulas, nothing that recalculates.
  That is bento/dash's job, and typed properties with saved views are already
  here as the tracker.
- **Link cards.** `/` → *Link to the web* makes a card for an address: title,
  description, site, an emoji and (if you want one) a picture, laid out like
  the page card it sits beside. Nothing is fetched — not when you make the
  card and not when someone opens the space. Other apps build this card on a
  server that reads the page's OpenGraph tags; a Bento file has no server and
  must not contact one, so the card shows what you type and the dialog says
  so. A card with empty fields is still a working link; a card with no address
  is a plain box that offers to become one. In Markdown it exports as a link,
  because that is what it is.
- **Comments.** Leave a remark on a block (Block options → Comment) or on a
  whole page (the page's ⋯ → Comment on this page), reply to it, and resolve it
  when it is settled. Markers sit in the margin beside what they are about, so
  they never move the writing; a page with something still open shows a count
  in the page list.

  A comment is workspace, not document: it is saved in the file so it travels
  with it, and it never appears in the reading view or on paper. The text is
  plain text — a comment cannot carry formatting, and cannot carry anything
  else either. Your name is the one the people panel already knows.

  Agents get the whole list in one call: `bento.comments()`, each thread saying
  whether it is about a block or a page.
- **A page leaves as its own space, and a space arrives inside another one.**
  "Export page as a space…" writes the page you choose — and, if you want, the
  pages under it — as a new .bento.html file: a whole space, not an attachment.
  It gets a new document id and none of this file's sharing keys, so it is a
  new document rather than a fork that would try to join this one's session.
  Only the images those pages use travel with them, and a link pointing at a
  page that stayed behind becomes text naming that page rather than a link to
  nowhere.

  The import does the same trip backwards: choose a .bento.html space (or drop
  it on the window) and its pages arrive under any page you pick. Ids that this
  space already uses are renamed — derived from the bytes, so the answer is the
  same everywhere — and the links inside the import follow them, so nothing
  arrives pre-broken and no link lands on a stranger page that happened to hold
  that id. Shared images are stored once. It is one ⌘Z, as the Markdown import
  is, and the imported file goes through exactly the same load contract and
  sanitizer as any other file you open.

- **A page can be as wide as it needs to be.** Column, Wide or Full width, in
  the page menu. Pages of writing keep a comfortable line; a page with a board
  on it can have the room. Boards already widened themselves — now they say so,
  and you can disagree.

- **The toolbar fits itself.** It used to fold at two fixed widths that were
  measured in English; German needs 50px more for the same buttons, and eight
  languages ship in every file. It now measures itself and steps down when it
  actually runs out of room — at any zoom level, text size or language.

- **You can see who else is here.** A coloured initial sits on the page each
  person is reading, so a shared space shows at a glance where everyone is
  working. Click somebody in the people panel to go to them.

  The button beside ⋯ tells you the truth about three different situations:
  live with others, open in another window on this computer, or not shared at
  all. Nothing leaves the file until you start a session.

- **Live collaboration.** Two tabs of the same space, or two people with the
  same file, now edit it together: changes merge per character, and the file
  you save carries the state so a copy edited on a plane rejoins as a fork
  rather than overwriting anyone.

  A space goes live only when it arrived carrying a session — a file that was
  saved or shared — or when you start one. A fresh space and a template stay
  offline, as they always have.

  When somebody else deletes the page you are reading, you surface at the page
  above it rather than being thrown back to the start. And their typing never
  says "Edited" in your window; only the unsaved dot moves, because the file on
  disk is out of date either way.

- **Fixed: Save was partly off the screen on a phone.** Measured on a 390×844
  viewport, the topbar laid out 467px wide inside 390 and the Save button's
  right edge landed at x = 426 — 36px past the edge, on the one control that
  must never be unreachable. A phone now also folds the wordmark, undo/redo and
  the other-ways-to-save caret into the ⋯ menu, which already held the six
  secondary actions, and the ＋ Insert button keeps its icon without its word.
  Nothing is removed — undo and redo are in ⋯ carrying their shortcuts and their
  disabled state, and Save a copy / Export as Markdown join them there. The same
  fold now starts at the drawer breakpoint (820px) rather than 720, because at
  768 — an iPad in portrait — the save caret still ended 27px off the screen.
  The bar fits exactly at 320, 375, 390 and 768px, and is unchanged at 1280.

- **Fixed: every block cost a whole row of chrome on a phone.** The ＋/grip
  gutter is shown rather than hovered on touch (there is no hover), but it was
  laid out IN the flow: a one-line paragraph measured 68.4px tall, 36px of it
  affordances. The gutter moves into a reserved 44px start margin, out of the
  flow, keeping the grip — whose menu already offers "Add below". A one-line
  paragraph is 32.4px now; the reading column gives up 26px of width for it.

- **Callouts.** A boxed note, tip, important, warning or caution — `/callout`,
  the Insert menu, or type `[!warning] ` on an empty line. Press ⏎ inside one
  and the next line goes in with it; an empty line and ⌫ takes you back out.
  Click the mark to change which kind it is, or to give it an emoji of your own.
  The kind is named in words as well as coloured, so it survives a
  black-and-white printout and reads correctly without colour vision, and it
  exports as a GitHub alert (`> [!WARNING]`) with its nested blocks intact — including multi-line ones, which the first version quietly broke: a nested code block left its 2nd line unquoted, which ends the blockquote and unterminates the fence.
- **Code blocks are highlighted**, in eight languages — JavaScript, TypeScript,
  Python, Shell, JSON, YAML, SQL, HTML/XML and CSS — with a plain rendering for
  everything else. No library: the whole lexer, painter and palette cost 5.4KB
  in the shell, where highlight.js alone is ~120KB. Colour is applied when the
  page is drawn and never enters the document, so a highlighted block is the
  same bytes on disk as an unhighlighted one, and reading view and print show
  exactly what the editor shows.

- **A code block says what it is, and you can change it.** Hover a block for its
  language chip; the fence takes the language with it, so ` ```py ` opens a
  Python block. A language this build cannot highlight is kept as written —
  ` ```rust ` still round-trips, still exports as ` ```rust `, and will light up
  by itself when the lexer learns it.

- **Fixed: markdown shortcuts did not fire.** A space typed at the end of a
  line is inserted by the browser as a non-breaking space, so `# `, `- `, `1. `,
  `> `, `[] ` and `--- ` never matched their triggers. All of them work now.

- **Fixed: Enter and Tab inside a code block.** Enter adds a line instead of
  splitting the block, and Tab indents by two spaces instead of re-parenting the
  block in the page tree.
- **Import the notes you already have.** Drop a folder of `.md` files onto the
  window — or pick them — and each file becomes a page, the folder tree becomes
  the page tree, and `[[wikilinks]]` between the files become real links you can
  click. An Obsidian vault arrives with its structure intact: headings, lists,
  to-dos, quotes, fenced code with its language, dividers and inline
  `**bold**` / `*italic*` / `` `code` `` / `~~strike~~` / `[links](url)`.
  Frontmatter is kept verbatim in a folded block rather than being interpreted,
  because spaces has no properties model yet and inventing one in an importer
  would settle it by accident. Include the image files in the selection and
  they are embedded; an image the browser cannot open keeps its path as text
  instead of becoming a broken picture. The whole import is one undo step, and
  pages are always ADDED — nothing already in the space is replaced.
- **A space can be authored by an agent without flying blind.** `window.bento`
  gains `validate()` — every duplicate id, dead link, unknown block type,
  un-`alt`-ed image, orphaned asset and unreachable page, each with a severity
  and a fix — plus `outline()` (the whole tree, with headings, in one call) and
  `stats()` (where the bytes went, biggest assets first). `validate()` is
  silent on a good document; that is enforced by the test rig against the space
  every new file opens with.

- **Structured edits instead of rewriting the file.** `updateBlock`,
  `removeBlocks`, `moveBlock`, `updatePage` and `removePage` join
  `insertBlocks`, each one undoable step, each refusing rather than silently
  ignoring what it cannot do. A refused edit leaves no undo entry behind.
  Everything an agent writes goes through the editor's own sanitizer first, so
  the API cannot put anything in a file that the app itself could not have
  written.

- **A board can be a list, grouped by any field, in any order.** The view's
  controls were two buttons; they are five. **Board ⇄ List** switches the shape —
  the list has always rendered, but nothing in the app could produce one, so a
  view could hold a layout you could not undo. **Group** picks the field the
  columns come from. **Sort** orders by any field, and clicking the field you
  are already sorted by reverses it; **Manual order** is always the first item,
  because a board somebody arranged by dragging must be one click from getting
  that order back. A select sorts by its declared order, never alphabetically —
  "Backlog, Todo, In progress, Done" is a direction — and an unset value sorts
  last in both directions, because a blank estimate is not the cheapest issue.
  A sorted board still accepts a dragged card; it just stops pretending you can
  choose where in the column it lands.

- **Fixed: a field exported as `status: doing`.** Every field block carries a
  readable form — "Status: In progress" — which is the whole reason the format
  degrades instead of vanishing for an older build, a thumbnailer or a grep. The
  Markdown export was the one consumer ignoring it, and published the internal
  option id to the audience with no schema to look it up in. It now exports
  **Status:** In progress.

- **Fixed: a board exported as the word "Issues".** Downloading a tracker as
  Markdown gave you the view's title in italics and nothing else. A board now
  exports its issues — grouped as the board groups them, in the board's column
  order, each one a link back to its page, carrying the same chips the card
  shows — with the same filter and sort the screen is using applied.

- **A new space opens with a tracker in it.** The starter space gains a
  **Tracker** page — a board, and five issues nested under it that explain
  themselves: open a card and you are in an ordinary page with fields along the
  top. The tracker shipped invisible last round, findable only by someone who
  already knew ⌘⇧I existed. The demo issues are meant to be deleted, and say so.

- **Fixed: the page list closed every time you clicked a page.** Following a
  link in the sidebar dismissed it — right on a phone, where the drawer covers
  the page you just asked for, and wrong on every larger screen, where it
  collapsed the column and remembered the collapse. The list stayed shut on the
  next open, and the one after that. The phone drawer still closes; nothing else
  does.

- **Fixed: `newPage` accepted things that were not titles.** It takes a string
  where the verbs beside it take an object, so `bento.newPage({ title: 'x' })`
  is the mistake a caller actually makes — and it made a page called
  `[object Object]` and reported success. It now refuses, as does `newIssue` and
  `updatePage` for the same argument.

- **Fixed: pages could disappear from the sidebar and from the Markdown
  export.** Two people dragging pages onto each other — or one hand-edited
  file — could leave a pair each nested inside the other. Neither was reachable
  from the top, so both dropped out of the sidebar and out of exported
  Markdown while still sitting in the file, with nothing to say so. They are
  listed at the top level now.

- **Fixed: deleting a block could take blocks you did not select.** "What is
  nested under this?" was answered four different ways in four places, and on a
  document where a block's parent sits *after* it, one of those answers
  returned the whole tangle — including the block itself. There is one answer
  now, and it cannot tangle: a block is nested under its parent only when that
  parent is genuinely above it on the page.

- **Lines that work things out.** End a line with `=` and it answers:
  `budget - flights =`, `20% of 340 =`, `940 km in miles =`, `today + 3 weeks =`,
  `9:30 + 45 min =`, `sum above =`. Give something a name — `budget = 2400` —
  and the lines below can use it.

  **The answer is never written into your file.** The line stores what you
  typed, and the number is worked out each time the page is drawn. Change the
  budget at the top and every line below follows. Search, export and older
  versions of the app all see the expression, which reads perfectly well on its
  own.

  Type a sum *without* the `=` and it shows you the answer first, quietly, with
  a `Tab` to keep it — so nothing appears in your notes that you did not ask
  for. A line it cannot fully work out gets nothing at all: "Meet Ana at 3"
  stays a sentence.

  `bento.calc('20% of 340')` answers the same way for an agent.

- **Daily notes.** `⌘⇧J` opens today's journal — a page per day, made the first
  time you write in it rather than one for every day you happen to open the
  file. Arrows either side of the date walk to yesterday and tomorrow, and the
  entries nest under a **Journal** page, newest first, however out of order you
  wrote them.

  An entry is an ordinary page, so it searches, links, back-links, prints and
  exports like everything else — and you can rename one to "Monday — sprint
  kickoff" without it ceasing to be that day's. The date, not the title, is
  what makes it a journal. Logseq derives the same thing from a formatted page
  title, and their tracker carries the data loss that follows when the format
  changes.

  The date is stored as `2026-08-06` and SHOWN in your own language and format —
  Japanese readers see 2026年8月6日木曜日, German readers Donnerstag, 6. August
  2026, from the same file. `bento.journal()` opens today's for an agent, and
  `bento.journal('2026-08-06')` any day's.

- **A view can be a CALENDAR.** The fifth shape on the one layout button —
  board, list, table, gallery, calendar — and the one that answers *when*. It
  has two forms behind a second button: a month grid, and a timeline that reads
  newest first. Two forms rather than two entries in the cycle, because they are
  one question at two densities (a month grid is useless on dates spread over
  years, and a timeline cannot show you the shape of a week), and because the
  layout control is a cycle whose cost is one click for everybody every time
  they pass a shape they did not want.

  **Which date a page sits on is a rule, not a setting, and the view says the
  rule out loud**: its journal date if it is a journal entry, otherwise the
  first date field in the schema it carries a real date for. A page with neither
  is listed under "No date" — visible, because a calendar quietly holding fewer
  pages than the count beside its own title is a view lying about what it
  contains, and the pages it would drop are exactly the ones somebody forgot to
  date. A value that is digit-shaped but not a day (`2026-13-99`) is no date
  rather than a confident wrong one.

  Month names, weekday names and **which day the week starts on** all come from
  the reader's own locale, so the same file is a Sunday-first 2026年9月 in Tokyo
  and a Monday-first September 2026 in London. Nothing formatted is ever stored.
  Measured in a built shell: February 2026 draws 28 cells in four rows, August
  2026 draws 42 in six, September 35 in five — the count is derived from the
  month and the reader, never assumed.

  `layout: "calendar"` and `span: "timeline"` are additive: verified against a
  build that has never heard of either, which renders the board and round-trips
  both keys untouched. And `board`/`month` stay the ABSENT keys — a view cycled
  all the way round, span and all, is byte-identical to one nobody touched.
- **A page can show another page: transclusion.** The new `embed` block draws a
  live view of another page — or of one heading's section of it, chosen by name
  — attributed to its source and clickable through to it. It stores a
  REFERENCE and never a copy, so the source page stays the single copy of the
  words and every embed of it changes when it does.

  This closes a hole in the Obsidian import that nothing reported. `markdown.ts`
  had parsed `![[Page]]` since the importer was written and carried a comment
  saying "an embed of a note is just a link to it, because there is no
  transclusion in the model" — so a vault arrived with every embed silently
  demoted to a plain link. A whole line of `![[Page]]` or `![[Page#Section]]`
  is now an embed, and exports back as itself; an `![[…]]` inside a sentence is
  still a link, because a block cannot live in the middle of one.

  What the reader is never shown is a blank box. A loop (A embeds B embeds A)
  renders as a named placeholder that says which page repeats, an embed chain
  is followed at most three pages deep, a target that has been deleted says so,
  and an `anchor` that matches no heading says THAT rather than quietly falling
  back to the whole page. `validate()` names all four (`broken-embed`,
  `embed-cycle`, `no-section`). An embed also appears in "Linked from" like a
  page link does — it is the strongest reference in the model, and the one you
  most want to be warned about before rewriting a page — and it survives being
  extracted or grafted into another space, where a target that did not travel
  becomes the same honest `[[Name]]` text a page link becomes.
- **A page becomes a deck.** Save → **Export page as slides…** turns one page
  into a `bento/slides` presentation: headings start slides, lists stay lists,
  a table stays a table, a board becomes a table of the rows it stands for, and
  a canvas becomes a slide with every card where you put it. The page's title,
  icon and cover make the title slide; the space's theme becomes the deck's.
  No hosted notes app can hand you a presentation you own outright, and this
  one can, because both apps are the same repository.

  **What it hands over is the deck's document JSON**, which you paste into
  Bento Slides through its own "Replace from JSON…" — not a finished
  `.bento.html`. A self-contained deck is a document spliced into a slides
  SHELL, and the only ways for this app to have one are bundling half a
  megabyte of another app into every space or fetching it, which is the one
  thing opening a document must never do. The Markdown export sets the
  precedent: write the other format faithfully and hand it over.

  **Nothing is fetched, and nothing is dropped in silence.** Every picture
  travels as its bytes, re-interned in the deck's own asset table; anything
  that would still reach the network — including bytes hidden one `asset:`
  indirection away, the hole closed on the reading side in 0.1.x — is left out
  and said out loud. The dialog lists what did not come across before you
  download anything, and the same list is written into the deck's speaker
  notes, so a presenter opening it next week is told too. Speaker notes are
  otherwise NOT invented: mapping review comments onto them would move a remark
  addressed to a person into a file people present from.
- **A view's filter can ask a real question.** It had two things to say — "show
  me what is open" and "show me these values" — under five layouts that exist to
  hold books, tasks and dates. "Published after 2020", "due this week", "not
  tagged draft", "title contains onboarding" and "has no due date" were all
  unaskable. A view now carries **conditions**: a field, an operator and a
  value, built in the Filter popover and listed there in words.

  Eleven operators, chosen per field type rather than collected. Numbers and
  dates get `is more than` / `is at least` / `is less than` / `is at most`, and
  two of them AND into a range. Dates also get relative windows — Today, This
  week, This month, In the past (which is what "overdue" is), In the future —
  resolved against **your own day in your own timezone**, and against your own
  locale's week: the same file answers "this week" as Monday–Sunday in Berlin
  and Sunday–Saturday in Chicago, because a week start is a reader's fact and
  not a document's. Text gets `contains` / `does not contain`, matching what is
  on the screen rather than what is stored underneath, so a status matches its
  label. Everything gets `is` / `is not` and `is empty` / `is not empty` — the
  question membership could never ask, because an unset value is the absence of
  a value rather than one of its values. A condition can also ask about the page
  **title**, which is not a property and no field name could reach.

  Conditions are a flat list with one switch — **Match all** or **Match any** —
  and no nesting, deliberately: a filter you cannot read at a glance is worse
  than one that cannot ask everything, and the popover is a sheet on a phone.
  The Filter chip counts them alongside the old two.

  Nothing written before this changes. Every existing filter runs through
  exactly the code it always did and selects exactly the rows it always did, and
  a view whose conditions are all removed goes back to being byte-identical to
  one nobody ever filtered. An **older build** opening a file with conditions
  ignores them, shows a superset of the rows, and says so in the banner it
  already had for a newer sort — and a **newer** operator meeting this build
  does the same rather than hiding rows for a rule nobody can see.
- **The arrow keys move between blocks, and within one first.** Every block is
  its own `contenteditable` host, which is what keeps a Selection block-scoped
  so splitting and merging can never re-mint an id — and the price, until now,
  was that the browser's own caret movement stopped dead at a block boundary.
  ↑ and ↓ did nothing at all; ← and → did nothing at the edges. There was no
  arrow handling in the editor whatsoever.

  ↓ from the first line of a wrapped paragraph means its second line, not the
  next block, so the question asked is not "which block is this" but "is the
  caret on the edge VISUAL line of its host" — measured off the caret's own
  rectangle against the host's line boxes, never counted in characters, because
  where a line wraps depends on the font, the width, the language and the marks.
  The goal column is kept across consecutive vertical steps, so down onto a
  short line and down again comes back out near the original x, and a pointer
  ends the run. ← at the start of a block goes to the end of the one before and
  → at the end to the start of the next. It crosses callouts, toggles and canvas
  cards for free — they render in document order — and a table is stepped by its
  GRID, because cells are row-major in the DOM and column-major on the screen;
  entering one from above or below lands in the column the goal column is over,
  not in the first cell. The table's own ⇥ and ⏎ are untouched.

- **Tab on a block with nothing above it now says so.** A space expresses
  nesting with one field — `Block.parent`, pointing at a preceding sibling — so
  the first block at its level has nothing to nest under. `indent()` walked
  backwards looking for one, found none, and returned in silence: no indent, no
  feedback, no explanation, which reads as a broken app rather than as a gesture
  that does not apply. It refuses out loud now, in the status line and with a
  nudge on the block itself, and the indent control shows the reason before the
  key is pressed.

  The alternative was to allow it by storing an indent LEVEL, the way Google
  Docs does. That is a permanent format addition and a SECOND way to express
  nesting, which the renderer, the markdown export, the outline, the graph and
  the CRDT would each have to reconcile forever; a silent Tab is worth an
  afternoon and a duplicate nesting model is worth every future version. Notion,
  Workflowy, Bear and Logseq all refuse the same case, because they all nest by
  parenthood too. Nothing about the format changed. ⇧Tab still outdents — and
  now explains itself when there is nothing to outdent from — and Tab still
  commits a showing calc answer before it considers indenting at all.

- **Bullets, numbers, to-dos, quotes, headings, indent and outdent have a
  control.** There were none: the formatting bar is inline-only and appears on a
  SELECTION, which is the wrong trigger for "make this a bullet" — you want that
  with a caret and nothing selected. So the block's own format is a row at the
  top of the block menu, the one the gutter grip opens and the one that is
  already a bottom sheet on a phone. Indent and outdent existed on no surface at
  all before this, at any width: ⇥ and ⇧⇥ were their only gesture, and a phone
  keyboard has neither. ⌘/ opens the menu from the keyboard, since the gutter is
  hover-revealed and ⇥ inside a block is indent.
- **A page with no cover gets a procedural one — on the home page and on every
  gallery card, and nowhere else.** A gradient plus a geometric figure (orbs,
  bands, a dot lattice, rings, facets or waves), seeded from the page id, drawn
  at render time and never written into the file: `cover` absent stays absent,
  an older build sees no cover exactly as before, and a saved space does not
  grow by a byte. The same id draws the same cover on every machine and every
  reload; a page that gains a real cover shows that and nothing else, and a
  page whose cover is removed gets its procedural one back. The gallery already
  tinted its coverless cards on a hue from the id — this is that tint with a
  figure on it, in the same two hues at the same alphas, over the theme's own
  ground, so one SVG is right in light and in dark.

  Home page and gallery only, on purpose. A cover is a full-bleed band that
  pushes the title down and lifts the icon into a disc; on a space of two
  hundred plain notes that is two hundred posters, and a journal entry under a
  banner is wrong however restrained the artwork. The two surfaces chosen are
  the two that already single a page out. Never on paper (5cm of toner for a
  figure nobody chose) and never in the file-manager thumbnail (a still of the
  author's document, and this is not in it).

  Measured with real pixels, the SVG rasterised over the theme ground, across
  400 ids covering all eight hues and all six figures: the card's letter-mark
  keeps at least 4.29:1 in light and 3.28:1 in dark (34px bold; the figure
  costs about a point against the plain tint, which sat at 6.55 and 4.13);
  the icon on the home page's disc reads at 9.94:1 light / 9.30:1 dark. The
  disc's EDGE against the cover is 1.33–2.31:1 in light and 1.91–3.53:1 in
  dark — the disc is white-on-a-wash by design, as it is over a pale
  photograph, and its shadow carries the boundary; the glyph is what has to
  read. Shell +1,412 B.
- **A finger can do the four things only a mouse could.** Reordering a block,
  nesting a page in the tree, moving an issue card between columns and moving a
  card on a canvas were all mouse-only: the first three are HTML5
  drag-and-drop, which never fires from a touch, and the fourth listened for
  `mousedown`. Two had a fallback (Move up / Move down in the block menu; tap a
  card's status chip) and **the page tree had none** — nesting a page was
  impossible on a phone by any route. Press and hold now starts the same drag,
  and holding a card at the edge of a board or a list scrolls it along, since at
  390px only one of six columns is on screen at a time.

  A finger that MOVES is still scrolling. Nothing is captured until the press
  has been held still, so a swipe that starts on a card scrolls the page exactly
  as it did before.

- **Pinch to zoom the graph.** One finger already panned it, but zoom was on the
  scroll wheel alone — so on a phone the one view whose whole point is a crowded
  picture could be shoved around and never scaled. Two fingers zoom about the
  point between them and pan at the same time; the second finger also ends the
  one-finger drag it interrupts, so the two gestures no longer fight.

- **A menu taller than the window has items nobody can reach.** Measured on a
  390×800 phone: Insert laid out 19 items 1000px tall, putting Table, Link to
  the web, Image and Video or audio 253px below the screen with no gesture that
  reaches them — the menu is positioned inside a fixed bar, so the page cannot
  scroll to them. ⋯ lost its last five the same way. Both scroll now, and this
  was never only a phone bug: on an 860px laptop window the last Insert item was
  off the bottom too.

- **A sideways swipe stops at the edge of what it is scrolling.** A board or a
  wide table that runs out of content handed the rest of the gesture to the
  browser, which on a phone is the back-navigation swipe. It ends where the
  board does.

- **A wide page stops giving away a third of a phone.** "Wide" is 80% of the
  window, which is a sensible proportion on a desktop and 283px on a 390px
  phone — with the block gutter's 26px that left a 257px column inside a 390px
  screen. It takes the whole width below 850px and is unchanged above it
  (measured at 1400px: 872px before and after). And the sharing button, alone
  among the toolbar's controls, was 35×29 rather than the 40×40 every other one
  gets on a touch screen.
- **Callouts, quotes and captions survive a trip through Markdown.** Four
  places where the exporter and the importer disagreed with each other, each
  measured by exporting one block and reading it back:
  - A **GitHub alert** — `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`,
    `[!CAUTION]` — now imports as a callout of that tone, with everything in
    the box (lists, code, a nested alert) as its body. The export already
    wrote alerts; the importer read them back as a plain quote with `[!WARNING]`
    as its first words. Alerts written by GitHub or Obsidian read the same way,
    including Obsidian's lower-case tags, fold markers and text on the tag
    line. Other tags (`[!info]`) stay a quote, word for word.
  - A **quote with a line break** exported its second line without `> `, so a
    blank line inside it came back as a quote followed by a loose paragraph.
    Every line is marked now.
  - An **image caption** leaves as the Markdown title, `![alt](src "caption")`.
    The importer already read that title as the caption; the exporter was
    dropping it. An image's size still does not survive — Markdown has no
    place for it.
  - A **divider** comes back as the same block the editor made.

  `scripts/test-spaces-md-strict.ts` holds every block type to this bar: 13 of
  the 20 now come back byte for byte (9 did before), and the other 7 — toggle,
  link card, media, field, board, page link, canvas — are pinned with the
  reason, so the rig fails if one starts to qualify without the pin being
  lifted on purpose.
- **Footnotes.** A mark in the prose, the note at the foot of the page — write
  `[^1]` where the mark goes and the note appears as a numbered slot below the
  page to write into. Notes print, export as `[^1]: the note.` and import back
  the same way, so an Obsidian or Pandoc vault keeps its footnotes in both
  directions rather than losing them silently on the way in.

  **The number is never stored.** Footnotes are numbered by order of appearance
  and the number is worked out when the page is drawn, the way a magic note's
  answer and a slide's page number are: put a new reference above two existing
  ones and they renumber to 2 and 3 with nothing in the file changing. Measured
  in the built shell — `[^1]` renders as "2" while `block.html` still says
  `[^1]`. A stored number would have been wrong from the first sentence anyone
  moved, and nothing would have said so.

  **The reference is text, not markup**, which is the whole reason it survives
  editing: `[^1]` moves with the prose through a keystroke, a sanitize pass, a
  canonicalisation and a merge exactly the way the word beside it does, because
  there is no offset to keep in step and no attribute for the allowlist to have
  an opinion about. It also means a build that predates this shows the sentence
  with `[^1]` in it and hands the `footnotes` key back untouched — verified by
  loading a footnoted document into a shell built from the previous release.

  A reference whose note has been deleted still renders, numbered, into an
  empty note; a note whose reference has gone is kept, never quietly dropped.
  `bento.validate()` reports both (`dangling-footnote`, `orphan-footnote`) and
  names the block. Costs 3,176 bytes on the shell.
- **A saved copy of a shared space rejoins its live session with its offline
  edits.** ⌘S, Save a copy and both self-update writes now stamp the live
  session's sync state into the file (`collab.sync`), as bento/slides always
  has. Before, a copy edited away from the session reopened as if it had never
  synced: its edits stayed in that copy and never reached anyone else, and an
  edit to a paragraph somebody had also changed was overwritten by theirs.
  Measured in two Chrome tabs: edit in one, save, edit the saved file offline,
  edit in the other tab meanwhile, reopen — the old build ends with the two
  tabs disagreeing; this one shows both edits in both tabs. View-only copies,
  page extracts, Markdown and JSON exports, and "Duplicate as a new space…"
  carry no sync state, and a file opened read-only is never re-stamped.
- **⌘Z no longer undoes who a space is.** Undo restores a snapshot of the
  whole document, and it used to bring that snapshot's identity back with the
  content: edit something, then Stop sharing, and the next ⌘Z switched sharing
  back on, silently rejoining the room you had just left. A key rotation could
  be undone into the revoked key the same way, and a new docId or a read-only
  mode reverted to whatever the snapshot held. Undo and redo now move content
  only. The docId, the live-session credentials and the read-only and template
  modes always stay as they are in the open space. Restoring a version, the
  recovery banner, Replace from JSON and `bento.loadDoc` follow the same rule:
  they replace the pages, title and theme, and never the space's identity.
  Bento Slides had the same bug.
- **A copy that cannot write never gets writer chrome.** Whether a copy may
  write was decided by `collab.role !== 'reader'`, so the live-show
  `'audience'` role — and any role added later — passed as a writer: an
  audience copy opened editable, was labelled Editor in People, and made local
  commits the relay then refused. It is an allowlist now (`copyCanWrite` in
  `share.ts`, the same shape as bento/type's): no role field or `'writer'`
  writes, anything else opens view-only. Every gate — the boot lock, the Share
  popover, the People label — asks that one function. Plain files and legacy
  rooms open exactly as before.
- **Fixed: an edit made while the file was being written could be marked saved.**
  Saving takes a moment — the file is reconnected, the space is written out,
  the disk answers — and a word typed in that moment went into the space after
  the file's copy had already been taken. When the write finished, the unsaved
  dot went out anyway, so the file was missing the edit and nothing said so.
  Now each save writes the space exactly as it was when that save began, and
  the dot goes out only if nothing has changed since. Anything newer — your own
  typing, a colleague's edit arriving live, an undo — keeps the dot on and goes
  into the next save. Two saves in quick succession wait for each other instead
  of writing the file at the same time, and so does "Update this file" in
  About. A save that fails now says so ("Save failed — see console") instead of
  leaving "Saving…" on screen, and the space stays unsaved.

- **Restoring from this browser checks what it restores.** The recovery
  banner's snapshot and every History entry are kept in the browser's storage,
  which every local Bento file shares, so they are now treated like a file
  that arrived from somewhere else, as Bento Slides already treats them. An
  entry that names a different space, is not a bento/spaces document, was
  written by a newer version, or is oversized is not restored: nothing
  changes, and the entry is left where it is. Text in a restored entry is
  cleaned the way an imported space's is. A bad entry never raises the
  recovery banner in the first place. Reading copies and view-only copies
  don't offer to restore at all.

- **Every menu is the suite's menu now, and it behaves like one.** Insert, ⋯,
  the save caret, the block and page ⋯ menus, a board's group, sort, filter and
  source menus, a field's options, a code block's language and a callout's tone
  are all built on the kernel's shared menu. You can walk every one of them with
  the arrow keys and close it with Escape, and focus goes back to the button
  that opened it. Opening one menu closes any other. Four things this fixes,
  each measured in the built file:
  - A menu closed with Escape left its click-away listener behind, and that
    listener closed the NEXT thing you opened on your first click inside it:
    Escape a block menu, press ⌘K, click in the search box, and the search
    vanished.
  - On a phone the ⋯ menu was 950px tall on an 844px screen. Its last three
    rows, which are the only ways to save a copy or export on a phone, could
    not be reached. It now ends inside the screen and scrolls.
  - The Insert menu's last row ran off the bottom of a 1440×900 window. Insert
    is one line per row now, with the Markdown shortcut (`#`, `1.`, `>`) on the
    right. The descriptions stay on the `/` menu, where you learn them.
  - With About or the shortcut sheet open, `[` collapsed the page list behind
    it and `?` opened a second sheet on top. Nothing reaches the page under an
    open dialog now.

  On a phone, every anchored menu is a sheet at the bottom of the screen,
  including the page ⋯ menu, which used to be a small popup over the drawer.
  Rows are 44px tall under a finger. Shortcuts are right-aligned and written
  in one order, ⌃⌥⇧⌘ (⌥⌘N, not ⌘⌥N). They are hidden where there is no
  keyboard. Only menus whose rows have consequences keep a second line saying
  what each row does (save a copy, archive, delete, page width). The overflow
  button is ⋯, not ⋮, as in slides. A search, import or export dialog now
  closes with Escape wherever the focus is, not only while it is inside the
  card. The graph view puts focus in its card, not on the dimmed page behind it.

- **Every dialog and both side panels are the suite's.** About, the keyboard
  shortcuts, Search, Link to page, Link card, Import, the import reports,
  Export page as a space, Print and the graph now use the kernel's dialog. Each
  one keeps the keyboard inside it: Tab used to leave the import dialog on 23
  presses out of 25. Escape closes any of them wherever the focus is. Each opens
  on a real title (17px, D4) rather than a small grey caption, with the
  corner, shadow and scrim slides uses.
  - The shortcut sheet no longer draws a blue ring around itself when it opens.
    Its shortcuts are written in one order, ⌃⌥⇧⌘.
  - In Search and in Link to page, the arrow keys move through the results while
    you keep typing, and Enter opens the highlighted one. Before, a result could
    only be reached with Tab.

  The page list and the properties panel are the kernel's side panel. You drag
  the edge to resize, double-click it to reset, and use the chevron to close or
  open. Below 820px each panel is a drawer over the page. Your widths and
  open/closed choices are kept exactly as before, under the same keys. Opening
  and closing the drawer on a phone never changes what a desktop remembers.

- **The phone bar, the dialogs' buttons, and messages you must not miss.**
  - **Phone targets.** Every control in the phone bar is a 44px target now.
    Five of them were 40px and the Live button was 35×29. Page rows and their
    ⋯ are 44px too; they were 28px and 20×20.
  - **Save on a phone** is a square icon button. It used to be a 66×40 dark
    slab with the icon at one end. The unsaved dot is a badge on its corner.
  - **The Live button** sits on the same grid as the buttons beside it and has
    no frame of its own.
  - **Dialog buttons.** A secondary button in a dialog looks like a button:
    Import's "Choose a folder…" and "Choose a space…" read as plain words
    before. The primary button's text follows the theme, so it no longer
    disappears in dark mode.
  - **About's links** are darker, 4.5:1 or better. They were 3.23:1.
  - **Messages you must not miss** now show as a notice at the foot of the
    window, the way slides shows them. That covers:
    - a change the relay refused;
    - a file that could not be read;
    - a page that cannot contain itself;
    - "every page opens wide from now on";
    - a copy that was written.

    Before, these were the same small grey line in the bar as "Edited", and it
    faded in under two seconds. "Edited" and "Saved" stay on the bar.
  - **Small fixes.** The properties panel's section headings get a real
    disclosure caret, where the old one rendered as a dot. The share panel sets
    "Reset access…" apart from the rows above it.

- **The top bar is slides' top bar.** Same padding (8/14) and spacing (10
  between groups, 6 inside one), the same mark at the same size, a 220px title
  in regular weight, and every button on the same 30px grid. The Save half is
  slides' width with its caret; it stays the dark primary button. The unsaved
  dot is a badge on Save's corner at every width. Language (the globe) and the
  keyboard shortcuts (`?`) now sit in the bar's corner, as in slides. The globe
  opens the same list of languages slides shows, with the current one ticked.
  Choosing one rebuilds the chrome in that language. Share is labelled "Share".
  ＋ Insert stays one menu, next to undo and redo where slides keeps its insert
  tools, and ⋯ closes the row.
  - **It narrows as slides' does.** Labels go first, then the word beside the
    mark, then controls fold into ⋯. On a phone the bar always folds. Below
    what even a folded bar needs (about 370px), it scrolls sideways instead of
    cutting off ⋯, and its menus still open fully on screen. Before, spaces
    dropped its labels only at 800px, where slides drops them at 1360.
  - **On a phone** the mark stays in the corner as a 44px button to About, and
    the Pages button follows the title. Language and Keyboard shortcuts are in
    ⋯ once the bar has folded.
  - **Fixed:** changing the language in About took the Share button out of the
    bar until you reloaded.

- **Everything that opens from the top bar is slides' too.** Menus, the Share
  popover, the dialogs, the shortcut sheet, the notice pill and the update
  chip now take slides' measurements: 30px menu rows in 13px regular type (the
  Save menu 12.5px, as in slides), the icons in the same ink as the words,
  hairline separators, a 4px gap under the button, slides' shadow, and in dark
  mode slides' slightly lighter menu surface. The Save button and its caret are
  slides' primary split, pixel for pixel, at every width.
  - **The Save menu holds everything that acts on the file, in slides'
    order.** Save a copy, Duplicate as a new space, the Markdown and page
    exports, Encrypt with password (Change or Remove once set), then Version
    history, Copy document JSON, Replace from JSON and Import Markdown. Most of
    these used to be sections of the About dialog; About now holds what slides'
    About holds — the version and updates, your appearance and language, the
    file's numbers and the document's properties.
  - **Encrypt with password asks twice**, in a dialog, instead of a single
    browser prompt; Version history and Replace from JSON open as their own
    dialogs.
  - **⋯ appears only when the bar is too narrow**, as in slides, and then holds
    the buttons the bar gave up followed by the Save menu. Its other rows moved
    to where slides keeps their kind: New page, Today's journal and New issue
    to the foot of ＋ Insert; Graph and Print to the bar beside Reading view;
    "Make this page an issue" to the page's own ⋯ menu; About to the wordmark.
  - **The Share popover is laid out as slides' is**: your name on one line,
    People, the connection line in amber or green, Share a copy, then the
    session controls — its actions plain one-line rows like the Save menu's.
  - **An update found at launch shows slides' peach version chip** beside the
    wordmark and says so once; clicking it opens About on a fresh check.
  - **Every Save row and Share action says what it does** in its hover
    tooltip, as slides' do, and a screen reader announces it as the row's
    description. The
    Save list scrolls under the bar on a short window instead of running off
    it, menus cast a deeper shadow in dark mode, and a keyboard focus ring
    in the accent colour marks where you are in the bar, menus and dialogs.

- **The bar's labels are slides' labels.** The `?` button and its sheet are
  "Shortcuts & tips", ⋯ is "More actions", Print is "Export PDF (print)", the
  Save caret reads "Save as… — copy, new space, password", the wordmark reads
  "About bento/spaces — version, updates, licenses", and the Save row is
  "Duplicate as new space…". The translations are slides' own wherever slides
  has the same string.

- **Insert is slides' insert group.** The single ＋ Insert menu is gone.
  The bar now has one button per kind of thing: Text ▾, Image ▾, Table,
  View ▾, Code and Comment. Chart and Embed appear on builds that have those
  blocks. A kind with variants opens a small menu of them, for example
  headings, lists, quote, callout, toggle and divider under Text, or Board,
  List, Table view, Gallery and Canvas under View. Video and Audio are now
  separate rows.
  - **A new block goes after the one you are in**, not at the foot of the
    page. The caret lands in it, and one undo removes it. With no caret it
    goes at the end.
  - **New page, Today's journal and New issue** moved to a ＋ ▾ beside the page
    list's ＋, with their shortcuts. ＋ is still New page.
  - The labels hide on a narrower window as slides' do. On a phone, the
    whole group is in ⋯, under captions. The `/` menu lists the same families
    in the same order, with the same captions.
- **Page templates, and a template for the daily note.** Open a page you would
  like to reuse, and the page's ⋯ menu offers **Save as template**. From then on
  the ＋ above the page list offers a blank page or any of your templates, and
  the new page arrives with the blocks, the icon and the width of the one you
  saved. With no templates saved the ＋ makes a blank page exactly as it always
  did — the picker only appears once there is something in it.

  The one that earns the feature is **Use for daily notes**: pick a template in
  **Templates…**, in the ▾ beside that ＋, and every new journal entry starts
  with your structure instead of an empty page. It is the most-used workflow in Obsidian and Logseq and it
  was the only thing a daily note here could not do.

  Write `{{date}}` anywhere in a template and each new page gets its own date
  there — `{{date:iso}}` for `2026-03-14`, `{{date:short}}` for a tight space,
  `{{date+1:iso}}` for tomorrow, plus `{{time}}` and `{{title}}`. Expanded ONCE,
  when the page is made, so what lands in the file is ordinary text an older
  build reads the same way. A journal entry gets the date it is FOR: backfilling
  Tuesday's note on Thursday writes Tuesday.

  Templates live in the document (`doc.templates`) rather than as hidden pages,
  so they never appear in search, the graph, backlinks, the sidebar or the
  Markdown export — and the flip side, stated plainly: they travel with the FILE
  and not with a page you graft into another space. Additive as ever: a file
  written before this has no templates key and opens unchanged, and turning the
  daily-note setting off deletes the key rather than storing a default. Saving
  or deleting a template is one ⌘Z.
- **A page can answer to more than one name.** "Also known as" in the page
  panel takes a comma-separated list — "NYC, the Big Apple" on a page titled
  New York — and every one of those names reaches the page from a
  `[[wikilink]]`, from ⌘K search, and from the `[[` page picker. All three, on
  purpose: an alias that links but cannot be searched means you file something
  under the name you use for it and then cannot find it by that name, which
  reads as the search being broken rather than the alias being half-built.

  The alias is resolved where a name becomes a page id, so what gets written
  into the file is an ordinary `#p/<id>` link — backlinks, the graph, export,
  print and collaboration never learn that aliases exist. `aliases` is a new,
  absent-by-default key; clearing the last one deletes it again, so a page that
  had an alias and lost it is byte-identical to one that never had one, and an
  older build round-trips the array untouched.

  Two pages can claim one name, because a file arrives already written. The
  resolver settles it the same way in every copy — a title always beats an
  alias, then document order — and `bento.validate()` reports it as
  `alias-collision`, naming which page a `[[link]]` will actually reach. It is
  the one place this app tells you about a clash it resolved on your behalf.

- **Unlinked mentions: "this page is named in six others you never linked."**
  Under the backlinks, every place this page's title or aliases appear as plain
  words somewhere else, each with the sentence it appears in and a button that
  turns those exact words into a link.

  Most of the work is in what it refuses to find. A title inside a code block
  or a code span, inside a link you already made, inside a URL or a mail
  address, or in the middle of a longer word is not a mention; nor is a block
  that already links here; nor is the page's own text. Names shorter than three
  characters are not scanned for at all, because a page called "It" mentions
  everything.

  **CJK was designed for, not discovered.** A word-boundary rule built for
  English does not degrade in Japanese, it returns exactly zero — every kana
  beside a name is a letter, so the boundary never opens. So a boundary is
  required only where the name's own edge is a word character in a script that
  separates words, and two Han characters count as a whole name where three
  Latin ones are the floor. 私は東京に住んでいます mentions 東京. The cost of
  that rule, stated because it is real: a Han name also matches inside a longer
  Han compound.

  And it is not the quadratic thing it sounds like. Reading a page scans the
  document ONCE for that page's names, so the cost is the size of the space and
  not the number of pages in it: measured on a synthetic 1000-page, 2.5MB
  space, 6.5ms per page open, against 1.9ms for the backlink index the app
  already built. A 100-page space is 1.3ms.

- **A toggle leaves as `<details>` and comes back a toggle.** It used to export
  as `- text` and return as a bullet, with its fold state gone and its contents
  loose. Now it is `<details open>` or `<details>`, then `<summary>`, then its
  contents as ordinary Markdown, then `</details>`. GitHub, Obsidian and any
  browser draw that as the same fold. The importer also reads `<details>` as
  GitHub READMEs write it: the summary on its own indented line, on one line
  with its body, or never closed. It takes one fact from the tag, whether it
  says `open`, and copies nothing else from it, so an `onclick` or `ontoggle`
  on it reaches nothing. A space with no toggles exports exactly as before, and
  the rig now checks that byte for byte.

- **An image keeps its size through Markdown.** The width you dragged, and the
  pixel size that holds its space while it loads, now follow the image as a
  Pandoc attribute list: `![alt](src "caption"){width=60% w=640 h=300}`.
  Pandoc and markdown-it-attrs read that. GitHub and Obsidian show the braces
  as text after the picture, which only happens on a sized image. Only numbers
  are written and only validated numbers are read back: a width between 10% and
  100%, and both pixel sizes or neither. Any other key or value is ignored and
  the image is kept.

- **A link card comes back a link card.** It still leaves as a link,
  `[title](url) — description`, followed by a comment,
  `<!-- bento:card site="…" image="…" -->`. GitHub, Obsidian and browsers
  hide the comment, so the page reads as the link and nothing else. The comment
  is what marks the line as a card, so a README line that happens to be a lone
  link stays a paragraph. It also carries the fields the visible line cannot:
  site, icon and thumbnail, plus title and description for a card with no
  address. Every field is checked on the way back in. The address must be
  http, https or mailto, and anything else is dropped. The thumbnail must be an
  embedded picture: no remote address and no svg. The other fields are stored
  as plain text. One loss is deliberate: a thumbnail embedded as more than 512
  bytes of data is not written into the Markdown, because in a plain editor it
  would be a screen of base64 after every card.

- **A video or audio clip comes back a clip.** It exported as a Markdown link
  and returned as a paragraph, losing controls, loop, muted, poster, size and
  caption. It now leaves as `<video>` or `<audio>` carrying those fields, with
  a link to the clip inside it. Obsidian and browsers play it. A renderer that
  strips the tag keeps the link, which is exactly what the old export was.
  Autoplay is written as `data-autoplay`, so the file never makes another
  renderer start the clip; this app records autoplay and never obeys it. The
  importer also reads clips as READMEs write them, including a `<source>` child
  and a tag spread over several lines. Nothing is copied from the tag by name.
  The source must be an embedded clip or an http(s) address, and the poster an
  embedded raster picture or an http(s) address. Anything else, such as a
  `javascript:` source or a relative path, arrives as its label and the address
  as plain code text, never as a player.

- **Every inline mark survives Markdown, and Pandoc's colour spans come in.**
  Bold with italic (`***both***`, the way the exporter writes the pair)
  came back wrongly nested and now comes back as written. Colour still leaves as
  `<span class="sp-fg-red">`, which GitHub and Obsidian show as clean text, and
  a highlight still leaves as `==x==`. The importer now also reads
  `[words]{color=red}` and `[words]{bg=yellow}`, but only for the nine palette
  colours. A name outside the palette, or any other key, leaves the span as the
  text it was.

- **Page links, boards and canvases come back as themselves.** A page link
  leaves as `[[Title]]` on its own line. Obsidian reads that as a link to the
  note, and the importer turns it back into a page card for the page with that
  title, whether it came in the same import or is already in the space. A link
  to no page stays the text it was. A board leaves as a
  ```` ```bento-view ```` fence: its settings on one JSON line, then its issues
  as readable `//` lines, which the importer ignores and the next export writes
  again. A canvas leaves as a ```` ```bento-canvas ```` fence holding its
  settings and each card's position, with the cards following as their own
  lines, so the positions survive. The fences are read with a JSON parser into
  the block's own fields. No id, type, parent, text or comments can be set that
  way, and a fence that does not parse stays the code block it looks like.

- **A block something points at keeps its id through Markdown.** A block
  with a review thread, or one a `#p/page/block` link targets, now exports
  with ` {#id}` after its line. That is Pandoc's heading-attribute spelling,
  which markdown-it-attrs also reads after any block. The importer gives the
  block that id back. Blocks nothing points at carry no id, so most exports
  do not change at all. Ids stay unique. A block copied in another editor
  with its id keeps its words and gets a fresh id. Two notes in one import
  cannot share an id, and neither can a note and the space it is imported
  into; the later holder is renamed and its children follow it. Only plain
  identifiers are taken, and never a name like `constructor`. Two limits:
  the threads themselves do not travel, because Markdown has nowhere to put
  them, so what survives is the anchor they re-attach by. And a table or a
  divider never carries an id, because the attribute would break the row or
  the rule.

- **A space can have a design.** About → Design offers six: **Ledger** (a
  grotesque grid, figures in a monospace, cobalt rules), **Almanac** (an
  editorial serif, a drop cap, marigold for its accent), **Studio** (the
  Bento tile — a canvas or a gallery becomes navy with slate, coral and cream
  compartments), **Broadsheet** (a news serif under double rules, justified,
  with pull quotes), **Typescript** (a typewritten manuscript) and **Riso** (a
  two-ink risograph zine). Hover one to see it on the page; clicking it is one
  undo step. The design travels in the file; each reader's light or dark
  setting picks between the design's two palettes, and the app's own bar and
  panels stay the reader's. It prints (in its light palette) and it is what a
  file manager's thumbnail shows. A file with no design looks exactly as it did.

  **Customise…** makes the current design the space's own and opens a panel
  beside the page: colours for light and dark, a face for headings, body,
  labels and code — including a font file you drop in, which is embedded like
  a picture — and the layout switches (callouts, quotes, tables, rules, drop
  cap, tiles…). Every value is checked before it is used, and a colour that
  would leave text under 4.5:1 is not used. Every design keeps the five
  callout tones (note, tip, important, warning, caution) five distinct
  colours of its own; a custom design that paints them alike gets its base's
  five back.

  The Markdown export now opens with the design as front matter (`design:
  almanac`), and importing it into a space without a design brings the design
  along. Format: an optional `design` name and an optional `designs` map; an
  older build shows the default look and keeps both. The designs use fonts
  already on the reader's machine — nothing is fetched. Shell 271,810 →
  300,835 B (+29,025; roughly 12 KB of that is the picker and panel's 115
  new strings in nine languages).

- **A page can have its own design, and a section passes its design down.**
  Each page's ⋯ menu — and the properties panel — has **Design**: "Same as
  parent" (or "Same as space" at the top), showing what that comes to, then
  every design. Hover one to see it on the page; choosing is one undo step,
  and going back to "Same as parent" leaves the file exactly as it was. Set
  one on a section and every page inside it takes it, unless a page sets its
  own. **Customise…** from there makes a design of that page's own, kept in
  the space, without touching the section or the rest of the space.
  Everything shown inside a page — gallery cards, boards, page cards, another
  page embedded in it — takes the design of the page you are on, not the page
  it points at. Printing the whole space prints each page in its own design;
  the file's thumbnail shows the home page's. **Save ▾ → Export page as
  Markdown…** writes the page you are on as one note, with its footnotes and
  with `design:` in its front matter when the page chose one itself, and
  importing notes puts each note's design back on its own page — an import no
  longer changes the space's own design. Format: an optional `design` on a
  page; an older build shows the space's design and keeps it. Shell 364,703 →
  368,299 B (+3,596).

- **Every copy of a space is built by one shared table.** The view-only copy,
  the editor invite, Copy document JSON, Duplicate as new space, Export page as
  a space and Save a copy now take their fields from the copy rules every Bento
  app shares, and each field of a space is declared in exactly one class, so a
  new field cannot reach a copy until somebody says what it is. What changes
  for a reader: a view-only copy of a space that has a reading-copy setting is
  marked read-only in the file, so it also opens locked in a build that knows
  nothing about sharing roles (and still says it follows the live session); a
  top-level field this build does not know stays out of a view-only copy, an
  invite and Copy document JSON, and is kept by the file, Save a copy and
  Duplicate; Copy document JSON no longer carries the reading-copy or template
  settings; an invite no longer carries them either, so a template space's
  invite cannot open as a new space outside the session. Version history kept
  in the file (not in this build yet) is already classified: it travels with
  the file, a duplicate and an invite, and never with a view-only copy, Copy
  document JSON or a page export.

- **A space you can hand to a reader.** "Save a reading copy…" (in Share)
  writes a second file that opens as a **document** rather than as an editor:
  the pages, the tree, ⌘K search and print, and none of the machinery for
  changing them. The eye toggle is the same view for the file you are writing
  in — it now takes the tools away rather than merely switching them off, and
  every page carries a Previous / Next pair so a reader can go through a space
  without hunting the sidebar.

  What the copy leaves behind is the point, and it comes in three grades:

  - **Cryptographic.** No `collab` block at all, so the copy holds no room, no
    read key and no private signing key of any kind. Whoever you send it to
    cannot read the room, write to it or join it, because the material a
    connection must present is not in the file. Making the copy starts no live
    session either.
  - **Format-level.** Comment threads are gone from the bytes (page-level and
    block-level, replies included), and so is the version history kept in the
    file, and any field this build does not know.
  - **Cosmetic.** The reading-copy setting itself. It states what the file is
    and the app honours it; anyone can open the HTML and change it back. It is
    intent, never a lock.

  Old builds ignore the setting and open the space editable, which is the
  correct degradation: the guarantees that matter are bytes that are not in the
  file. A reading copy of a password-protected space is written encrypted with
  the same password, and carries no file-manager preview. A view-only copy that
  follows the live session still says so when it opens.

- **Version history inside the file.** Every save records what changed in the
  document itself, so the history travels with the file to another machine and
  to anyone you send it to. The browser-local timeline is unchanged; **Save ▾ →
  Versions in this file…** sits beside it. Each version shows a one-line
  summary, made in your language when the list opens, and a **Changes** view of
  the words that went and the words that arrived. **Restore** brings back
  everything the space had then: its pages, title, home page, theme, design,
  footnotes and page templates. It is an ordinary edit, so `⌘Z` takes it back,
  and it never changes which document this is, who it is shared with, or the
  history itself. A save costs a few hundred bytes, not a copy of the space;
  history is capped at 128 KB and sixty versions, and past that the oldest
  versions fold together. A password-protected space keeps history too, inside
  the encryption. History remembers text you deleted, and the dialog says so:
  invites and the file carry it, while reading copies, view-only copies, Copy
  document JSON and a page exported as its own space leave it out. **Clear history** removes it.
  Pasting document JSON over the space no longer touches the history, and
  neither does undo.

- **Burndown, burnup and cumulative flow.** A tracker could always say what is
  open today and never what was open last Tuesday. Now the space keeps a small
  record of itself, one row of counts per day you work in it, and a new
  **Chart of progress** block (Insert → View ▾) draws it over a period —
  "New two-week period from today" starts one and records the scope as it
  stands. A day nobody worked in the file is drawn as a gap, labelled *Not
  recorded*, never filled in; a thinned older reading draws dashed. Today's
  point always comes from the issues as they are now, and editing them never
  rewrites an earlier day. The record holds counts only — no page names, no
  people — and it is written while you edit, never when you merely open the
  file. It is capped at 32 KB beside history's 128 KB; past that the oldest
  days thin to weekly, then monthly. Like version history it stays with your
  own copies and invites, and leaves reading copies, view-only copies, Copy
  document JSON and exported pages; each collaborator's file keeps its own.
  ⌘Z never erases it, and neither does pasting document JSON.
- **Invites say they carry the history, and can leave it out.** When a space
  has version history, **Share → Invite to edit…** now asks first: "This copy
  includes the space’s version history." Ticking **Leave version history out**
  saves the invite with no versions, so the deleted text in them stays behind;
  the file you are editing keeps all of them either way. The default is to
  include it. A space with no history goes straight to saving, as before.
- **A live session shares only the space's content.** Spaces now tells the
  sync engine which document fields are content, so a collaborator's copy only
  ever sends those. A field written by a newer version of Bento is kept in your
  file when it arrives, but never passed on to the rest of the room.
- **Dark chrome's borders and fields match Bento Slides.** In dark mode the
  interface's dividers and outlines are a shade lighter (`#333a45`, was
  `#2e353f`) and text fields, selects and inputs are a shade lighter
  (`#12151a`, was `#10141a`) — the values slides uses. A page's design keeps
  its own colours.
- **Every field looks like slides' fields.** Text fields, selects and text
  boxes in the panels, dialogs and popovers now share the look slides uses: a
  thin border, rounded corners, the theme's field colour, 26px tall, and an
  amber ring when focused. Before this, the page inspector's **Also known as**
  field and the **Save as template** name field showed the browser's grey,
  square, sunken box. In dark theme, the **Replace from JSON** box was white,
  and the link card, view filter and Add property fields sat on a different
  shade from the rest.
- **Restoring after a crash keeps the progress record from both copies.**
  When the "Unsaved changes from a previous session" banner restores, every
  day recorded in either the file or the recovered copy is kept. If both have
  the same day, the newer copy's reading wins. A day is never counted twice
  when one copy has thinned older days into weekly or monthly rows. Version
  history comes back with the recovered copy. If you cleared the version
  history before the crash, it stays cleared. Undo, restoring a version and
  pasting document JSON still leave both records exactly as they are.
- **The recovery banner warns when the recovered copy looks older than the
  file.** It now says "This recovered copy looks older than the file you
  opened. Keep the file unless you know it’s newer." **Keep the file** is the
  default and has focus. It closes the banner and deletes nothing, because two
  devices' clocks can disagree. **Restore anyway** still brings the copy back.
  When the copy is not older, the banner keeps its usual wording, and
  **Restore** is now its default button. The words and behaviour match
  bento/slides.
- **Spaces says when crash recovery is off.** When bento/home declines to keep
  a recovery copy because the space is too large, the save status says "Crash
  recovery is off for this space — it’s too large to keep a backup copy. Save
  often." It says so once per space, and never for an encrypted space, which
  never keeps a recovery copy.
- **A slimmer top bar, closer to bento/slides'.** Reading view is now a
  floating button at the page's bottom-right corner (bottom-left in
  right-to-left languages), where slides keeps its Slideshow button. It stays
  there in reading view, so it is also the way back; Esc still works. Graph
  moved to the page list's header, beside ＋. Properties left the bar: open it
  with `]`, with the panel's own arrow at the window's edge, or, on a phone,
  from ⋯. Search stays in the bar.
- **A sealed space keeps no readable copy in this browser.** A space sealed
  by a password or by the identity seal writes no crash-recovery copy and no
  version, and shows no recovery-off notice. Opening a sealed space never
  offers a readable copy an earlier unsealed session left in this browser, and
  deletes that space's copies. Neutral title while sealed,
  matching the saved file's title: the tab reads "bento/spaces", from the
  password prompt on.
- **Using spaces at phone width no longer shuts the panels on the desktop.**
  Widening the window past the phone breakpoint used to save the phone
  drawers' state as your desktop choice, so the page list and the properties
  panel stayed shut on every later wide load. A phone drawer opening or
  closing now never changes the desktop layout, and widening the window
  brings back the layout you last chose there. `[`, `]` and the panel
  chevrons at desktop width are remembered as before.
- **The calendar's second shape is called Agenda, and calendars go by Due.**
  The calendar's Month button now switches to **Agenda**. It used to say
  "Timeline", the same name as the timeline layout, which is a different
  picture. Files are unchanged: an agenda is still saved as
  `span: "timeline"`, so existing views open exactly as before. A page with
  both a Start and a Due date now sits on its Due day. A page with only a
  Start still sits on its Start day, and a journal entry still sits on its own
  date. The line above the grid states the order, for example "Dated by the
  journal date, then Due, Start."

- **Every menu row is one line, as in slides.** The `/` menu drew each kind
  of block on two lines, its name over a sentence, so a laptop screen showed
  ten kinds; it shows nearly twice that now. The name stands alone, a Markdown
  trigger (`#`, `1.`, `---`) sits at the row's end where the kind has one, and
  the sentence is the row's tooltip and its screen-reader description. Typing
  in the filter still matches it, so "warning" finds Callout. The page's ⋯
  menu, a view's source and filter menus and the design picker follow the same
  rule. Where a row reports something rather than describing itself (the
  design a page wears, which way a view is sorted, a field's type), that value
  sits at the row's end. A sorted row now shows the direction it IS sorted,
  where it used to show the direction a click would switch to.

## [0.1.0] — 2026-08-03

First release.

- **A space is one file: a tree of pages, in HTML you can mail.** Pages nest,
  the sidebar is the tree, and everything — text, images, structure, the editor
  itself — is in the single file you saved. No account, no server, no folder of
  attachments that goes missing when you forward it.

- **Writing that gets out of the way.** Markdown as you type — `# `, `- `,
  `1. `, `> `, `[] ` and `**bold**` each become the thing they describe — a `/`
  menu at the caret for every block type, a grip to drag blocks and pages into
  a new order, and `[[` to link a page by name, which offers to create that
  page if it does not exist yet.

- **Links go both ways.** Link to a page and that page lists who linked to it.
  Nothing to maintain: backlinks are derived, so a space stays navigable
  without anyone curating an index.

- **Find anything, and change it everywhere.** ⌘K jumps to any page or block
  by content; ⌘F finds and replaces across the whole space, not just the page
  you are looking at.

- **Images that do not make the file unmailable.** A phone photo is downscaled
  to fit the column before it is embedded, and the space says so — with the
  original one click away. Identical images are stored once. Measured: a 4.9 MB
  photograph embeds as 33 KB.

- **Reading view.** Hide the editing surface and read — or hand the file to
  someone else, who sees the same thing. Printing and PDF export follow the
  same rules: toggles print open, archived pages are excluded.

- **Nine languages.** English, Deutsch, Español, Français, Italiano,
  Português, 日本語, 中文 (简体 / 繁體). The interface follows the reader, not
  the document, so one file reads in each person's own language.

- **Archive rather than delete.** An archived page leaves the sidebar and the
  search results but stays in the file, restorable, because the file is the
  only copy there is.

- **A space does not phone home when you open it.** If a document references
  an image on the web, it is not fetched until you ask — the placeholder names
  the site first. Opening a file someone mailed you should not tell a third
  party that you read it, and nothing else in a space touches the network.

- **Password protection, autosave and recovery, signed self-update** —
  the platform guarantees, on the same terms as bento/slides.
