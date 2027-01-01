# Changelog

All notable changes to **bento/slides**. The app version is baked into every
shell as `APP_VERSION` (from `slides/package.json`) and shown in the About
dialog; a shipped file updates itself through the signed release channel.

The format (`bento/slides`, version `1`) is additive and stable — every version
below opens files from every earlier version, and unknown fields are preserved.
This project's versions roughly follow semantic-ish `0.MINOR.PATCH` while it is
pre-1.0.

## [Unreleased]

- **What you type stands, or you are told.** Two people who worked in one deck
  while one of them was offline could overwrite each other in tables, speaker
  notes, charts, remarks and titles, and nobody noticed. Now the words of both
  go into a table and a list of remarks. Where two wrote in the very same place,
  one version stands for everybody; whoever wrote the other one sees both, and
  *Put mine back* brings theirs back.
- **Somebody deleted a slide or a text box you had just written in?** You are
  shown your words, and *Put my words back* brings it back.
  Both need this version on your side. A colleague with an older version is not
  told anything, as before.
- **A text that is still open loses nothing any more.** While you typed in a text
  box, a cell, the speaker notes or a name, whatever others wrote there
  meanwhile was overwritten when you left it; in a table your word could even
  land in another row. Now only what you typed goes in, in its own row. If the
  place was deleted meanwhile, you are shown your words and can put them back.
- **Back online, a shared deck connects at once** instead of up to 30 seconds
  later.
- **Start empty.** When Bento opens with its example, a line at the foot of the
  window says so. Start empty there leaves one blank slide, without a question,
  and ⌘Z brings the example back; Keep it, or your first change, takes the line
  away. The command is in the File menu too, where it was called Start from
  scratch, and asks first when the deck is yours.
- **Share and Save say so.** Both buttons show their word wherever the bar has
  room for it; on a phone, their signs.
- **Two commands have a clearer name:** Set a password… was Save with password…,
  and Save as new deck… was Duplicate as new deck…. The command search finds
  them by the old names too.
- **On a phone, Save is on the screen again.** At the width of most phones Save
  and the ⋯ menu were outside the bar until you swiped it. The button for the
  Format panel is in ⋯ now, which makes the room.

- **Two people can change the same text at the same moment.** When both
  formatted the same words, or one typed inside words the other had just
  formatted, the words could be there twice or the new letters end up behind
  them. Now each change is sent by itself. With somebody who still uses an
  older version it can happen as before, but less often.
- **The recovery copy in this browser is more dependable.** When the browser had
  closed its store, or could not open it, no copy was kept until you reopened the
  deck. Now one is kept again soon after. If the deck is too large for a
  copy, or the device is full, you are told once, and whether your changes are
  in the file.

## [1.4.0] — 2026-12-27

- **A new deck goes online only when you share it; before, every saved deck
  did.** Up to 1.3.2, a deck connected to the relay from its first save,
  whether or not anyone had shared it. Now a new deck stays off the network
  until you press Share ▸ Go live, save a copy for others (Invite to edit…,
  View-only copy…, Audience copy…) or start a broadcast. So a plain file you
  email no longer connects the two of you: to work together, send the copy
  that Invite to edit… saves. A deck gets its keys when it is first shared, so
  a plain copy you gave away before that is a deck of its own. Save your own
  file after the first share, so it is live the next time you open it; in
  another browser or on another computer, a file you did not save since does
  not find the session again. Decks shared before keep their keys. Cancel the
  save dialog and the deck is not live, though the relay may already have
  received its encrypted copy. Decks saved by 1.3.2 or earlier, and copies of
  them, still connect whenever they are opened, also after updating, because
  they can't be told apart from decks that were really shared; Share ▸ Stop
  sharing, then a save, ends that for the file and later copies of it. When
  you go live, the others get the deck as it is and every edit made since you
  opened the file, including text you typed and deleted again in that visit.
  If that matters, save, close and reopen the file first.
- **A saved file no longer holds what you deleted.** The part of a file that
  lets copies edited apart be merged used to keep deleted text and the last
  values of deleted elements, readable to anyone who opened the file's source,
  also in decks nobody had shared. Saving with this version clears it out.
  Files and copies saved before still hold it, and so does an edit that goes
  out when you go live (see the first entry).
- **Themes: restyle a whole deck in one click.** File ▸ Themes… (also in ⌘K
  and the slide panel's Theme section) shows twelve themes — Classic, Bento,
  Paper, Swiss, Mint, Midnight, Ember, Terminal, Aurora, Dune, Blueprint and
  Bloom — each previewing the slide you are on. Pick one and every slide takes
  its colours, fonts and chart colours at once; colours you chose yourself
  stay as they are (see-through ones too), each tile shows exactly what
  clicking it will do, clicking the theme the deck already has changes
  nothing, text that would become hard to read on its new background is given
  a readable theme colour, a big number that a wider font would push onto a
  second line is set a little smaller so it still fits its box, and one ⌘Z
  (also while the gallery is open) takes the whole restyle back. Works
  offline, and older versions of Bento open a restyled deck with the same
  colours. The built-in layouts now follow the deck's theme too, so a new
  slide on a dark deck comes out dark; their grey text is now the deck's text
  colour, slightly faded, which on a white slide looks almost exactly like
  before.
- **New from template: six ready-made decks to fill in.** File ▸ New from
  template… (also in ⌘K, and at the foot of the New-slide picker) opens six
  ready-made decks: a pitch deck, a project status update, a lesson, a product
  launch, a research talk and a sprint retrospective. Each is a complete,
  editable deck of 7 to 9 slides with its own colours, type and layouts, and
  speaker notes that coach the presenter; most include charts or tables. They
  are built into the file, so they work offline and need no account. Use
  template replaces this deck's slides and theme but keeps its name, document
  properties and live session; Add its slides puts them after the current
  slide in this deck's own colours. ⌘Z undoes either in one step. The
  template's layouts then appear under This document in the New-slide picker,
  so new slides match it. Template text is in English. Every template passes
  an accessibility review as shipped: each chart has alt text that reads out
  its values, every slide (quote slides included) has a title, all text
  reaches WCAG contrast against what lies behind it, and each slide's layer
  order is its reading order.
- **Find and replace across the whole deck.** Press ⌘F (Ctrl+F) to search
  every slide at once: text boxes, tables, code, chart titles and labels,
  speaker notes and comments, including hidden slides
  and variants. Enter, F3 or
  ⌘G in the bar steps from match to match, selects it and paints it on the
  slide; a match in the notes opens them. ⌥⌘F (Ctrl+H) adds the Replace row:
  Replace shows a match before it changes it, and Replace all changes every
  match in one step that a single undo takes back. Match case, whole words and
  regular expressions (with $1 in the replacement) are one click each. Fields
  such as {{page}} and formulas are never changed, comments are found but
  never replaced, and what you search for is not saved anywhere. Read-only
  viewers can search but not replace.
- **Slide sorter: see, reorder and group all your slides at once.** Press G
  (with no text box selected: a selected text box takes the letter as typing),
  or the grid button beside the Slides tab, to see the whole deck as a grid of
  slides. Select several with Shift- or ⌘/Ctrl-click, or Shift and the arrow
  keys, then drag them anywhere, or duplicate (⌘D), hide (H) or delete them
  together. Each change is one undo step, and a slide's variants always travel with it. Zoom the grid with its slider or ⌘+ and ⌘−; Enter or
  a double-click opens a slide, Esc or G goes back. **Add section** names a
  group of slides: its header shows in the sorter and in the slide list, where
  it collapses to keep a long deck tidy. Click a section's name to select its
  slides; rename it with a double-click, and move or remove it from its ⋯ menu
  (removing a section never deletes slides). Drag a section by its header in
  the sorter to move it whole. Sections only organise the editor: the show,
  slide numbers and PDF export are unchanged, and older versions of Bento open
  these files as before, simply without the headers.
- **Slides from an outline or Markdown, with code, tables and formulas.** File
  ▸ Slides from outline… (or ⌘K) takes notes, a Markdown file or an outline
  copied out of PowerPoint or Word and makes one slide per heading on the
  deck's layouts: `#` is the title slide, `##` a slide, `- ` a bullet, a later
  `#` a section divider, `>` lines a quote slide, and `Notes:` the speaker
  notes. Nothing is sent anywhere and no account is needed: the same text
  always gives the same slides. Text that would not fit is made a little
  smaller, and a list that is still too long carries on to a next slide with
  the same title, even for a very long paste. A title too long for its slide
  is shortened with "…", and its full text goes to the speaker notes. If some
  text still cannot fit (one line longer than a whole slide), Bento says so.
  Pasting an outline after clicking in the slide list does the same; pasted
  onto the slide it is a text box, as before. The new slides wear the deck's
  theme — its background, text colour and fonts — and follow a later theme
  change. The new slides go in after the current one, and ⌘Z takes them all
  back in one step. Files made this way open in older versions of Bento
  unchanged.
- **Check accessibility: find and fix what a reader would miss.** File ▸ Check
  accessibility (or ⌘K, "accessibility") lists what stands between your deck
  and someone using a screen reader or sitting at the back of the room:
  pictures, diagrams and charts with no alt text, text that is too faint
  against what is behind it (measured where its letters actually are), slides
  with no title or the same title as another, very small text, slides read
  aloud in a different order than they are laid out, empty text boxes, charts
  that tell series apart by colour alone, endless motion, and clips that play
  on their own without controls. Click a row to go to it. Most rows have a fix
  one click away — Add alt text, Mark decorative, Use as title, Fix order
  (which never changes how the slide looks), Delete, Add legend, Show controls
  — and each one is a single undo. The list keeps up as you, or anyone editing
  with you, change the deck. Mark decorative records that a picture needs no
  description; older versions of Bento show such a deck exactly as before.
  While you edit, screen readers now also hear which slide you are on and what
  you have selected.
- **An outline can hold code, maths, tables and images.** A ``` code fence
  in the outline becomes a real code block, coloured for its language
  (```js, ```py…); `$$ … $$` becomes a formula; a Markdown table
  (`| a | b |` over `|---|---|`) becomes a table, with its columns aligned as
  the colons say; and a picture embedded in the text becomes a picture, with
  its description kept for screen readers. A picture that is only a link is
  never downloaded: its link goes to the speaker notes, and Bento says so.
  An embedded picture that cannot be read (a cut-off copy), is too large or
  is past 40 in one paste is left out, and Bento says that too.
  Each is laid out beside or below the slide's text (always below on a
  portrait deck) and made smaller until it fits; long code and long tables
  carry on to the next slide, a table keeping one type size throughout. All of it
  can be edited like anything you insert yourself, and ⌘Z still takes the
  whole paste back in one step.
- **Four themes come with a backdrop, and every theme previews live.** Aurora,
  Dune, Blueprint and Bloom lay a soft backdrop under every slide that uses
  the theme's page or section colour: a gentle gradient, a glow of the accent
  colour or a faint pattern of arcs or grid lines, on ordinary slides and (in
  their own shade) on section slides. The backdrop follows the deck's colours
  if you change them later, stays put while you edit (it is locked, so clicks
  go to your content), and goes away when you pick a theme without one or give
  a slide a colour of its own. "Send to back" puts things just above it, never
  behind it. In the Themes panel, now docked beside the slide, hover over a
  theme (or arrow to it) to see it on the slide itself before you apply it;
  nothing changes until you click. Works offline, and older versions of Bento
  show the same backdrop. Applying a layout there takes the backdrop off that
  slide; choosing the theme again here puts it back. (Older versions list it
  as a layout of the deck's own, "Theme backdrop".)
- **Insert a diagram.** The new Diagram button (and ⌘K, Add a diagram…) draws
  a process, cycle, timeline, pyramid, 2×2 matrix, comparison columns, funnel,
  org chart or Venn diagram in your deck's colours, with live previews and 2–8
  items (each preview shows how many items that kind draws). It's made of
  ordinary shapes, text and connectors that you edit as usual, and it follows
  theme and palette changes. Duplicate the slide, move or restyle the parts,
  and present with Morph to animate between the two. It fits portrait and
  square slides too. ⌘Z removes it in one step, and older versions of Bento
  show it exactly as drawn. A screen reader reads its labels in the order you
  see them — top to bottom, then across — even round a cycle or along a
  timeline whose labels alternate above and below the line.
- **Icons.** The Icon button in the toolbar (or ⌘K, "Add an icon…") opens a
  searchable library of about 290 line icons (Lucide, ISC) built into the file
  — no internet needed. Search by name, by what an icon means ("launch" finds
  the rocket) or by category, also in your language ("geld", "お金"). Icons go
  in at the slide's centre in the accent colour, recolour when the theme
  changes, and resize and morph like any shape. They use two new optional
  shape fields, `strokeCap` and `strokeJoin` (round ends and corners); an
  older version draws them with square ends. The path tools (Corner, Smooth,
  Close path) and the line-end tips no longer appear for a path made of
  several parts, where they would have merged its parts or put arrowheads on
  its seams.
- **Suggest layouts.** Pick ⧉ Apply layout… in the slide panel (or ⌘K →
  Suggest layouts) and the slide's own content is offered in up to six
  arrangements that fit it — a picture beside the text or filling the slide, a
  title and its text, columns, a big number, a centred title, a quote, a figure
  with its caption — each drawn as a live thumbnail. They are worked out on
  your computer, nothing is uploaded, and the same slide always gets the same
  suggestions. One click rearranges the slide as one undo step and keeps every
  element: nothing is added, removed or rewritten, and colours stay yours
  (only the full-bleed picture turns its text white, and that text then stops
  following the theme's colours). Right-to-left text stays aligned to the
  right, and tables and code are moved but never squeezed. Because the elements
  stay the same, a duplicated slide set to Morph animates into its new
  arrangement.
- **Text boxes can shrink their text to fit.** Turn on Format ▸ Text ▸ Shrink
  text on overflow (or ⌘K, "Shrink text on overflow") and the text gets
  smaller as you type, paste or narrow the box, and grows back to the size
  you chose when there is room again. It stops at a readable minimum (60% of
  your size for body text, 70% for titles, never below 12 px (9 pt) for body
  text or 14 px (10.5 pt) for titles on a 1280-wide slide); past that the
  inspector says the text still overflows. If two people change the same box
  at once and its size no longer fits, the inspector says so and offers Fit
  now. Each change is one undo step. Older versions of Bento show the fitted
  size.
- **Replace fonts.** File ▸ Replace fonts… (or ⌘K) lists every font in the
  deck, where it is used, and which are not embedded; swap any for another
  everywhere in one step, keeping design-token bindings; ⌘Z undoes. A font
  viewers may not have gets a button that picks a font carried in the file.
- **Slide status and assignee.** Mark slides Draft, In review or Done and
  assign them to someone, from a thumbnail's right-click menu (one pick sets
  every selected slide, one undo takes it back) or from ⌘K (Set slide
  status…, Assign slide…). Each thumbnail shows a chip with the status and
  the name; the names offered are the people in the live session, you, the
  deck's author and names already used in the deck — no accounts. Status
  travels in the file and the live session; it is never shown in the show,
  print or exports, and audience
  copies, present-only files and templates leave it out.
- **Copies you hand out leave the team's working notes at home.** A
  present-only file no longer holds comments and their authors' names; it does
  hold your speaker notes and hidden slides, and its button says so. A deck
  embedded in a slide is treated like the deck around it: before, its notes
  and comments stayed in the file, also in an audience copy. Copies saved
  before still hold them.
- **A slideshow can run by itself.** In the slide panel, set Auto-advance (s)
  for the deck or Advance after (s) for one slide, and turn on Loop slideshow
  to start again after the last one. Press A during the show to pause and go
  on. It waits while the show's window is covered or minimised. 1.3.2 and
  earlier wait for a click.
- **Text boxes can have a background, a border, round corners and padding.**
  Open Box in the Format tab. The PowerPoint export keeps them; older versions
  of Bento show the plain text and keep the settings.
- **Text can type itself out.** Turn on Typewriter in the Animate tab. On a
  Morph slide the words that stay the same stand still and only the new ones
  are typed. Typewriter (s) sets the pace, now down to 0.01 seconds per
  character (it stopped at 0.08). Older versions of Bento type code blocks
  only, and no faster than 0.08. Thanks to tikurahul for the faster pace.
- **Drawn shapes morph point by point.** On a Morph slide, a pen shape, a path
  or an icon now changes its outline smoothly into the next one.
- **Shadow, blur and animation can be set on several elements at once.**
  Select them, set it once, and one undo takes it back.
- **More decks export to PowerPoint.** A deck written by hand or by an AI
  agent that leaves out optional settings no longer stops the export. A shape
  in such a deck without a line width, which was not drawn at all, now shows.
- **A live show survives a lost connection.** When the connection drops, the
  presenter is told that the audience is not receiving, and the show goes live
  again by itself on the same slide; after ten minutes away it stays ended, and
  says so. While a broadcast starts, the button says that it is connecting and
  another press cancels it; if the relay can't be reached it gives up after 45
  seconds and says so, instead of waiting without a word and perhaps going live
  later. The audience now gets every edit it may see while the show runs.
- **What you change offline reaches everybody.** Edits to a shared deck made
  without a connection could stay on your computer for good, without a word,
  when the others had opened their copies in between. Now Bento keeps sending
  them until the live session has them, also when you and the others are never
  online at the same time. The last words typed in a large deck before
  everybody closes it now arrive too. Someone still on 1.3.2 gets your edits,
  but their own offline edits can still be lost until they update.
- **A picture that is used again comes back for everybody.** In a shared deck,
  a picture that one person had deleted and another put back could stay broken
  for the others, without a word. Now the picture travels with the change, and
  a copy that lacks one asks the others for it. Until somebody who has it
  opens the deck, a sentence stands in its place. Someone still on 1.3.2 can
  neither send it nor ask for it until they update.
- **Offline mode reaches every open tab.** Turning it on (in Preferences) now
  disconnects every open live deck in that browser at once and cuts a download
  under way; before, a tab could stay connected. What you write meanwhile
  stays in the file, and the decks connect again when you turn it off. The
  Share button says when offline mode is on. It belongs to the browser, not to
  the file, as before.
- **Start or stop sharing in one tab, and every open tab of that deck in the
  same browser follows,** and says so. Tabs still running an older version, and
  other browsers, do not.
- **Reset access holds in every window of your browser.** After Share ▸ Reset
  access…, no other copy of the deck goes live in that browser any more: its
  other open windows and older files stay off and say so, and so do invited,
  view-only and audience copies from before. What you wrote in them stays.
  Save the deck after a reset, or no file has the new keys; then send new
  copies from it. If an older file of your own is the one you want to go on
  with, Reset access… there gives it new keys and a live session of its own.
  Another browser or computer does not know about the reset.
- **A very large edit no longer blocks the ones after it.** In a live deck, a
  large new slide or a long text now reaches everyone. A single text or other
  value over the live limit (about 1 MB) still can't be sent: Bento tells you,
  and everything else you change still gets through. Pictures travel
  separately, up to about 8 MB each; a larger one stays an empty frame for the
  others, without a message.
- **Two people changing the same text at the same moment end with the same
  text.** In rare cases their copies could stay different without a word.
  Something placed between two items that were added at the same spot now stays
  there for everyone.
- **Keys typed in a dialog stay in the dialog.** With Export slides as images,
  Compress pictures or Document properties open, Delete, the arrow keys and
  tool letters no longer delete, move or edit what is selected on the slide
  behind it, ⌘V no longer pastes onto that slide, and Space presses the
  dialog's button instead of grabbing the canvas. Esc now closes an open menu
  in the top bar.
- **Formulas with a macro inside brackets draw again,** such as (\dd x),
  (\grad f) or a macro of your own in ( ) or [ ]; before, the whole formula
  failed. Thanks to lvhaojie456.
- **Building the single file works on Windows,** from Git Bash. Thanks to
  terminalchai.
- **Saving works in more places.** Where the browser refuses to show its save
  dialog, Bento downloads the file instead. In a very large deck (over about
  127 MB), automatic saving no longer stops for good when the browser can't
  store the recovery copy.
- **A deck is saved into its own file, not over another one.** Duplicate as
  new deck… now goes on in the new file and leaves the original alone. A deck
  made from a template asks where to save it, and the template stays as it
  is, also when you drop it on the window or open it through the extension or
  the app. A deck dropped without permission to write no longer lands in the
  file of the deck that was open, and ⌘Z does not go back past a drop or a
  duplicate.
- **The dimmed prompt in an empty text box goes away as soon as you start
  editing it.**

## [1.3.2] — 2026-12-10

- **Security: update this file. This release fixes issues in live editing
  found in our own review.** What they were is described here once people
  have had time to update.
- **Undo in a live deck takes back only your own change.** Whatever someone
  else has changed since stays as they left it. If something you added has
  since been changed by someone else, undo keeps it and says so.
- **Editing a shared deck's file outside Bento.** Agents and scripts that edit
  a deck's file directly now have a supported tool, bento-edit
  (bento.page/tools/bento-edit.mjs), for decks that have been shared live: it
  writes the document and its live-sync state together, so a later open can't
  put the old text back. The agent guide (bento.page/agents.md) has the
  commands.
- **Blueprint paths for formula and code morphs.** A formula or code block on a
  Morph slide can show its paths while you present (Animate → Show paths): each
  moving symbol travels along a drawn curve, symbols leave in reading order, and
  what was removed is framed in red and set aside in a small tray. The tray
  stays on the slide and clear of everything else on it; when there is no room,
  the removed symbols fade where they stood. With paths shown the morph takes
  1.6 seconds unless you set its time, so the paths can be followed. The block
  can also set its own morph time and replay its morph in a loop, and the deck
  can choose the path and removal colours. Large morphs with paths stay
  responsive: paths are drawn for the first 400 symbols. Older versions of Bento open these
  files and play an ordinary morph. A chart now also follows a deck's own morph
  duration, and charts paired by morph name animate their data like charts
  paired by id. Thanks to tikurahul.
- **Brand a deck.** The Deck section of the slide panel has Brand name, Logo
  and Dark logo rows. They replace the bento/slides mark and name in the
  editor's top bar for this deck, and Remove brand puts them back. A logo is a
  picture (PNG, JPEG, WebP, GIF, AVIF or SVG) of up to 256 KB, stored in the
  file and always shown as an image. Older versions of Bento ignore the brand
  and keep it when they save. Thanks to tikurahul.
- **Print a stepped slide one page per click.** File ▸ Export now has Print
  with click steps… (also in ⌘K): a slide with reveal steps prints its initial
  state plus one page per click step, so the build-up order survives in a PDF.
  Plain Print or save as PDF… (⌘P) still prints one page per slide. Thanks to
  alphan3231.

## [1.3.1] — 2026-12-05

- **Security: update this file. This release fixes issues in live editing
  found in our own review.** What they were is described here once people
  have had time to update.
- **Speaker notes start folded, and fold out of the way.** A new editor
  opens with the whole canvas; folded, the notes take no room at all. A notes
  button beside Slideshow shows and hides them, and carries a dot when the
  slide in front of you has notes. Once you open or fold them, the editor
  remembers your choice.
- **The People panel says who vouched for someone, where the app you opened
  the file in can tell.** In an app that vouches for people (bento/home and
  the native apps, as they gain bento/id), a collaborator whose key is
  proven shows "✓ via id.bento.page", with "(passkey sign-in)", "new
  account", "account changed on <date>" or "unconfirmed since <date>" where
  they apply, and no ✓ at all for a sign-in that was revoked. If that app
  cannot pass on everything it was told, the row says "couldn’t check"
  instead of a ✓. Opened as a plain file or on bento.page, nothing changes.
- **A show started partway through no longer flashes the first slide.**
  Presenting from the current slide, or playing a slide's transition, showed
  the deck's first slide for a moment before the right one. The show now opens
  on the slide it starts from.
- **Saved files never carry a raw NUL character.** Document text that holds one
  (it can arrive through Replace from JSON or a shared session) is written into
  the saved title and first-page preview as U+FFFD, the character a browser shows
  for it anyway, so the file is still recognised as a genuine release. The
  document itself keeps the character.
- **In the People panel, a ✓ now comes from the person's own bento/id
  identity, and the name beside it is their address.** A collaborator gets a
  ✓ only for an identity they prove in this session, checked from the
  certificates they carry; one who names an identity without proving it reads
  "not verified". The name shown is the address the account was set up with,
  never a label someone chose for a device. A ✓ says who someone is, not what
  they may do: readers get one too, and it never adds a role or a remove
  control; a role nobody has proven reads "(unconfirmed)" beside it. Your
  own identity is offered only once you go live, once per file you open, and
  only where the app you opened it in has bento/id; until you agree to use it
  there, others read "couldn't check". Opened as a plain file or on
  bento.page, nothing changes.
- **The People panel says "account deleted" for your own deleted account.**
  When the app you opened the file in has seen your bento/id account deleted,
  your other devices in the session show "account deleted", with no ✓,
  instead of "this sign-in was revoked". Other people's rows never show it.
- **A live deck can join its session inside an app that allows it.** An
  embedded view keeps a deck off the network. When the app showing it names
  the one relay its deck may use, a live deck now joins its session there,
  and nothing else is let through. Anywhere that names none, nothing changes.

## [1.3.0] — 2026-11-22

- **A new editor for people who design in Figma, Keynote or PowerPoint.**
  Frames with auto layout, design tokens, components, boolean shapes, a pen,
  one-letter tools, a ⌘K command palette, a colour picker of our own, and
  fills and strokes in layers. Decks made with it still open in older
  versions, which draw what they know and keep the rest. Contributed by
  hugoassisj (#897).
- **Security: update this file. This release closes issues reported to us and
  found in our own review.** What they were is described here once people have
  had time to update.
- **Auto layout: a frame lines up what is in it as a row, a column or a
  grid.** Select some elements and press ⇧A, then set the gap, padding and
  alignment in the inspector's Auto layout section. Children can fill the free
  space, rows and columns can wrap, the frame can hug its content and
  clip what overflows, and dragging a child past a sibling reorders it.
  Children follow the frame while you drag it, and a selected frame shows its
  padding and gaps on the canvas — drag them to change them.
- **Design tokens: named colours, sizes, fonts and shadows, with light and
  dark modes.** A new Tokens view beside Slides and Layers holds named
  colours, numbers, font families, font sizes, opacities and shadows, with
  modes such as light and dark. Bind a colour, a corner radius, a stroke
  width, a gap or padding, a font, a size, an opacity or a shadow to a token,
  and changing the token — or the mode — changes every place that uses it.
- **Components: copies follow their main and keep your changes.** ⌥⌘K makes
  the selection a main component; insert copies from the Tokens view. Copies
  follow the main, keep what you change on them, and can be detached.
- **Union, subtract, intersect and exclude shapes into one.** Select two or
  more shapes and combine them from the toolbar, the right-click menu or
  ⌥⇧U/S/I/E. The result is a real path any version can draw, and it remembers
  its shapes: change the operation later, or release them.
- **A pen and one-letter tools.** V select, F frame, R rectangle, O ellipse,
  L line, P pen, T text — shown on the topbar's insert buttons and in the
  ? sheet. The pen places corners with a click and curves with a drag. While a
  path is selected, the topbar offers Corner, Smooth and Symmetric points and
  Close path.
- **⌘K opens a command palette**: search the editor's main actions by name,
  with each one's shortcut beside it.
- **Numbers take arithmetic.** Type `360/2`, `+24` or `*2` into any number in
  the inspector. Scrubbing a label no longer stops at the edge of the screen,
  and a multi-selection shows X, Y, W, H, rotation and opacity — "Mixed" where
  they differ, and an edit moves each element by the same amount. A padlock
  between W and H keeps any element's proportions.
- **A colour picker of our own**: saturation and hue, opacity,
  HEX/RGB/HSL/OKLCH, the eyedropper, the deck's tokens and theme colours, and
  the colours on this slide.
- **Gradients and layers of paint.** Fills and strokes can be solid, linear or
  radial; add, drag and remove stops on the stop bar and aim the gradient by
  its handle on the slide. A shape can carry several fills and several
  strokes, each with its own visibility, order and blend; older versions draw
  the top one.
- **Strokes inside, centred or outside**, with custom dash and gap; **each
  corner its own radius**; **flip horizontal / vertical**, for one element or
  a whole selection.
- **The canvas talks back.** Holding ⌥, ⌘ or ⇧ says what it does; moving,
  resizing and rotating show the numbers beside the pointer; an element that
  morphs shows where it comes from, the Animate tab previews the morph, and
  one switch pairs an element with its look-alike on the slide before.
  Pointing at a shadow preset or an entrance effect previews it.
- **Export from the inspector**: PNG at 1× or 2× and SVG that design tools
  open, or Copy as JSON, for the selection or the slide. The same section
  grades the element's contrast (AA / AAA) and takes alt text for anything
  that isn't text.
- **Lock and hide from Layers.** A locked element can't be clicked or dragged
  on the canvas; a hidden one isn't drawn. Files opened in an older version
  still show hidden elements.
- Popovers and menus open with a short scale-in, and sections fold smoothly;
  both stop under the system's reduced-motion setting.
- **Large pictures in a live deck upload once.** While you kept editing, a
  picture still on its way to the sync server was sent again after every
  change, several copies at once, and the server turned most of them away. A
  deck now uploads each picture once, waits a little longer after each failed
  try, and waits until the connection is ready before starting.
- **On a phone, Share stays on the screen.** With Share folded into the ⋯ menu,
  its panel floated beside the menu, see-through and overlapping it, and a
  collaborator with a long name could push it past the left edge of the screen,
  out of reach along with every share action. It now opens as a section of the
  ⋯ menu, never wider than the screen, and a long name ends in "…". Language,
  also folded into ⋯ on a phone, opens the same way.
- **No more "Restore unsaved changes?" for a deck you just saved.** In a
  browser where ⌘S downloads a copy, opening that copy could offer to restore
  changes it already held. It now opens quietly. Thanks to dannyward630 for the
  fix (#895).
- **A deck-wide font for code.** A deck can name the font its code blocks use
  (`theme.codeFontFamily`), so an embedded code font applies to every code
  block that does not pick its own. New decks use a monospace font; older
  versions draw those blocks in the deck's body font. Thanks to tikurahul.

## [1.2.13] — 2026-11-09

- **Security: update this file. This release closes issues reported to us and
  found in our own review.** Updating is all most people need to do; the first
  item has one extra step for decks you shared for live editing.
  - **A chart could run code when you hovered it in the show.** A chart's
    series colour went into its hover tooltip as written, so a deck could carry
    a "colour" that was really a piece of page code, and it ran when someone
    presenting or watching the deck moved the mouse over the chart. A file set
    to open straight into the show needed nothing more than that. The same
    colour could also arrive as a live edit from anyone allowed to edit a
    shared deck, and run on the deck owner's screen, where the page holds the
    keys that invite and remove people. The tooltip now draws its swatch only
    for a real colour. Every version with live charts before 1.2.13 is
    affected; 1.2.10 had already stopped the colour from loading a web
    address. If you shared a deck for live editing with people you would not
    give its owner keys to, use *Share → Reset access…* on it once you have
    updated. Reported by skeletonsec, and the live-edit route by hackchang
    ([GHSA-953g-9mj9-fwcj](https://github.com/nyblnet/bento/security/advisories/GHSA-953g-9mj9-fwcj)).
  - **A picture's fit or corner radius, a deck font's settings, or a slide
    background sent as a live edit could make your browser contact a
    website.** These values went into the page's styling unchecked: a
    picture's fit and radius in any deck, and a background or font arriving
    as a live edit (in a file being opened, those two have been checked since
    1.2.6). So a deck, or an edit from someone in a live session, could hide a
    web address in them, and the browser fetched it as the slide was shown. Whoever ran that address learned that you opened the
    deck, when, and from which IP address, and a font setting could also
    restyle the whole page. No code ran and nothing in the deck was sent, but
    offline mode did not stop it. A fit now draws only as one of its keywords
    and a radius only as a number, and backgrounds and fonts are checked
    wherever they are drawn, not only when a file is opened. Reported by
    skeletonsec
    ([GHSA-pq7f-rx54-wpf6](https://github.com/nyblnet/bento/security/advisories/GHSA-pq7f-rx54-wpf6),
    [GHSA-74q9-whx3-jm98](https://github.com/nyblnet/bento/security/advisories/GHSA-74q9-whx3-jm98)).
  - **The People panel could show someone else's key as verified.** In a
    live session, anyone with a copy of the deck, a read-only copy included,
    could appear under another collaborator's key. The panel marked that row
    as a verified identity and offered the owner *Remove* on it, which cut off
    the real collaborator instead. A key is now shown as verified, and can be
    removed, only once this session has checked that its holder can sign with
    it; until then the row reads *Claimed key*. Found in our own review.
  - **The QR projector page on bento.page could run code from its link.**
    bento.page/q/ plays a deck carried in its own address and wrote a text
    box's content into the page as written, so a crafted link or QR code ran
    code on bento.page, the site that also hosts the editor and the copies it
    keeps for restoring unsaved changes. The page now draws text and its
    basic formatting only, and runs no script but its own. This was fixed on
    bento.page on 8 November 2026, so there is nothing to update. Reported by
    skeletonsec
    ([GHSA-89c5-c27j-7c9w](https://github.com/nyblnet/bento/security/advisories/GHSA-89c5-c27j-7c9w)).
- **Typing `- ` or `* ` starts a real list straight away.** It used to type a
  bullet character that only became a list once you clicked out of the box, so
  Enter could not continue it. Now Enter starts the next bullet at the same
  level, Enter on an empty bullet ends the list (or steps a nested one back out),
  two spaces before the marker nest it, and ⌘Z right after puts the typed
  marker back. Typing a marker inside a bullet you already have no longer
  paints a second bullet beside it. Thanks to Hermholtz for the report
  (discussion #711).
- **Edits another program makes to your open deck are no longer overwritten.**
  When a sync client, a second editor or a coding assistant changes the file
  while it is open here, auto-save and ⌘S stop writing to it and a banner says
  so, with two choices. **Load the version on disk** opens the file as the other
  program left it, as one step ⌘Z undoes, and puts your edits into Version
  history first; a file that now has a password asks for it. **Keep mine**
  saves your deck over the file once, on purpose, and watching resumes. Before,
  auto-save silently replaced the other program's changes, or, once refused,
  stopped with nothing but "Save failed".
- **More room for speaker notes.** Drag the dividers between the current
  slide, next slide and notes, or focus a divider and use the arrow keys.
  The speaker view's View menu can hide either preview, speaker notes or the
  thumbnail strip. Show just the panes you need; notes or a single preview
  can fill the content area. Choices last while the editor stays open. Thanks
  to @msakowski.
- **A deck's pictures are saved on their own line, after the rest of the
  deck.** Inside the file, the deck used to be one long line with any picture
  data somewhere in the middle of it, so a coding assistant reading the file
  could not take in the slides without also wading through megabytes of
  images. Now the slides come first, and the pictures follow last on a line of
  their own; the note at the top of the file tells assistants to stop there.
  Older versions of Bento open these files exactly as before. Thanks to
  @steventhebrave.

- **`window.bento.read()`: a read for agents and scripts.** It returns the deck
  without its live-sharing keys, the same copy *Save ▾ → Copy document JSON*
  gives; `read({ compact: true })` gives the compact form. `compact()` now leaves
  the keys out too, and `validate()` names any sharing key a deck carries,
  read-only copies included, with what each one grants.

## [1.2.12] — 2026-11-02

- **Security: update this file. This release closes an issue found in our own
  review.**
  - **Clicking a shape in a presented deck could run code from the deck.** A
    drawing (svg) element could carry a setting that the presentation engine
    treats as a link to open in a preview window, and a click on it during the
    show ran whatever the setting held, inside Bento. A deck made for the
    purpose could read the open deck, including its sharing keys, and change
    the file. Bento now switches that preview feature off entirely and removes
    such settings from drawings. If you presented a deck from someone you
    don't trust before updating and clicked shapes in it, use *Reset access* on
    any decks you had open in that browser that are shared live.

## [1.2.11] — 2026-11-02

- **Lock an element so clicks and drags skip it.** A full-slide image or fill
  no longer gets in the way of drag-selecting the items above it. Select the
  element and press ⌘L (Ctrl+L), or use Lock in the Arrange section or the
  right-click menu; clicks and marquee drags on the canvas now pass over it,
  and arrow keys and Delete leave it alone. A locked element is still in the Layers list
  (with a padlock), and Alt-click reaches it, where it shows a padlock and a
  dashed outline until you unlock it. Presenting, printing and export are
  unchanged. With nothing selected, ⌘L still goes to the browser. Thanks to
  johnbeard.
- **Web addresses become links as you type and paste.** Type or paste
  `https://github.com` into a text box and it becomes a link once the word is
  finished (a space or Enter), leaving a full stop, comma or closing bracket
  after it outside the link; ⌘Z straight after turns it back into plain text.
  Only http and https addresses are linked. Thanks to Hermholtz.
- **Indent and Outdent in the formatting bar.** Select text in a bulleted or
  numbered list and the bar that appears now carries Outdent and Indent beside
  the list buttons, with Tab and Shift+Tab still doing the same. Thanks to
  Hermholtz.
- **Speaker view scales to its window.** The current and next-slide previews
  now resize with the presenter window instead of a fixed width, and notes are
  larger (24px) so they read at a glance. Thanks to tikurahul.
- **Lists survive the trip to PowerPoint and back.** A bulleted or numbered
  list used to arrive in PowerPoint as one run-together line. Each item is now
  its own bulleted paragraph, nested lists keep their levels, and numbers stay
  live, so PowerPoint renumbers them as you edit. Importing a PowerPoint deck
  brings plain bullets and numbered lists back as real lists, nesting
  included.
- **Links in text survive the trip to PowerPoint and back.** A web address
  linked inside a text box used to arrive in PowerPoint as plain words. It is
  now a working hyperlink there, and links to email addresses are kept too.
  Importing a PowerPoint deck brings its web links back as links. Bento's text
  keeps web links only, so email links come in as plain text, and the import
  report says so. Anything that is not an ordinary web or email address never
  becomes a link either way.
- **Formulas morph with a little spring.** When a formula morphs from one
  slide to the next, each symbol now travels to its new place with a gentle
  overshoot and settle instead of a plain glide, and stays lined up with its
  formula all the way even when the formula changes size between slides.
  Thanks to tikurahul.
- **Embedded fonts use their own bold.** A font added with "＋ Embed font
  file…" now declares the weights it contains, so Bold draws the font's real
  bold instead of a browser-thickened regular. Thanks to tikurahul (#850).
- **Pasted text keeps its spaces.** Pasting plain text, or text copied from a
  terminal or a code block, no longer squeezes runs of spaces into one: a
  monospace table keeps its columns, indentation stays, and a tab becomes four
  spaces. Thanks to Hermholtz.
- **Pressing an unselected object and dragging moves it again.** Pressing on
  an object that isn't selected and dragging in one motion selected it but
  didn't move it, so it took a second press. It now moves with the first.
- **Backslashes you type stay.** `a\-b` no longer loses its backslash when you
  click away, and `a\\-b` no longer loses one more on every edit. A backslash
  is dropped only where it escapes something (`\*not bold\*`, `\- not a bullet`);
  everywhere else, typed or pasted, it is text. Thanks to Hermholtz.
- **Drag a slide to the very end.** The sidebar now accepts a dropped slide on the
  last gap and on the New slide button, so a slide can be moved to the end of the
  deck in one drag instead of two moves. A slide's hidden states go with it.
  Thanks to Hermholtz.
- **Copy works on text that uses the deck's font.** ⌘C and the Copy menu item did
  nothing, silently, on a text box that had no font of its own (the usual case for
  decks written as JSON), so the next paste brought back the old clipboard. Such
  text now copies, and its embedded theme font travels with it. Thanks to b-per.

## [1.2.10] — 2026-10-24

- **Code can type itself out.** Give a code block the new Typewriter effect
  (Presenting panel) and, in the show, its code appears character by character
  behind a moving cursor. Morphing from one code slide to the next keeps the
  lines that stay and types only the new ones. A long snippet types faster, so
  no block takes more than six seconds, and reduced motion (M) shows it all at
  once. Thanks to tikurahul.
- **Saving a large deck is faster.** Saving no longer rebuilds the file's
  thumbnail preview from scratch when a slide's images are too big for it, and
  does its bookkeeping after the file is written rather than before. On a deck
  with large images, a save took about a third of the time in our tests.
  Thanks to tikurahul.
- **A new document saves where it was created.** A document made with New in
  the Bento app on iPhone, iPad or Android, or in installed Bento, saved its
  first changes into a second file and left the one you created empty. Its
  first save now writes to that file.
- **Clicking a slide no longer makes the slide list jump.** In a long deck,
  clicking a thumbnail could scroll the list so a different slide ended up
  under the pointer. The list now only scrolls when it needs to bring the
  current slide into view.
- **Security: update this file. This release closes issues found in our own
  review.** None needs anything from you beyond updating.
  - **Media from a live session was kept unencrypted in your browser.** Large
    pictures and video travel through a live session end-to-end encrypted, but
    Bento kept a decrypted copy in the browser's storage so it would not
    download them twice. Every file opened from your computer shares that
    storage, so another HTML file you opened from disk in the same browser
    could read it. Bento now keeps only the encrypted copy and removes the old
    one the first time it runs.
  - **A password-protected deck's title could end up in your browser
    history.** While such a deck was open, its title was shown in the tab, and
    browsers save tab titles in their history. The tab now shows the file name,
    or "Bento Slides", until the password is removed. Titles recorded before
    you updated stay in your history; delete those entries in your browser if
    they matter.
  - **A deck could make Bento contact a web address through a colour
    setting.** A web address written into a colour setting, such as a shape's
    fill or outline or a chart's colours, was fetched when the deck was opened
    or presented, telling whoever ran it when, and from which IP address.
    Nothing in the deck was sent and no code ran. Bento now takes only real
    colours in those settings. The chart case
    was also reported by skeletonsec
    ([GHSA-953g-9mj9-fwcj](https://github.com/nyblnet/bento/security/advisories/GHSA-953g-9mj9-fwcj)).

## [1.2.9] — 2026-10-17

- **Password-protected decks open again.** Since 1.2.0, a deck saved with a
  password showed "This file could not start" instead of asking for the
  password. It now asks for the password and opens as before. Nothing in the
  file was lost: the deck was intact, it just could not show the prompt.
- **A password-protected deck that won't open can be moved to the latest
  version on bento.page/convert.** Drop the `.bento.html` and choose "The
  same file, on the latest version". The page puts the file's document,
  still encrypted and byte for byte, into the newest signed release of its
  app. It never asks for the password and never decrypts anything. Open the
  new file and enter your password as usual. It works for any Bento file
  whose app has a published release, encrypted or not. As always, nothing is
  uploaded. An encrypted deck is only moved onto a release that can open it
  (1.2.9 or later).
- **Security: update this file. This release closes an issue found in our own
  review.** After updating, **open each password-protected deck, unlock it, and
  save it once.**
  - **A password-protected file showed its title before it was unlocked.** The
    file's page title and its suggested file name carried the deck's title,
    outside the encryption, so a locked file could show its title in a file
    browser, an email attachment or a search index. The slides themselves
    stayed encrypted. A locked file now carries a neutral title. Saving each
    protected deck once with 1.2.9 or later replaces the old title; copies you
    sent earlier keep the title they were saved with.
- **A browser too old for Bento now names the right app.** The notice it shows
  said every file was a spreadsheet; a deck now says it is a presentation.
- **A table written without a style opens.** A deck from another tool or an AI
  agent whose table had no style settings stopped the properties panel from
  opening; it now uses the default style.

- **Every text field looks the same.** Text boxes, dropdowns and text areas
  across the editor share one look: the same height, rounded corners, border
  and background, and Bento's amber focus ring instead of the browser's blue.
  The Appearance menu no longer has the browser's plain look, and in the dark
  theme the speaker notes, comment replies, position and size boxes, chart JSON
  and the Share name field no longer show a grey browser fill.

## [1.2.8] — 2026-10-16

- **Indent and outdent bullets.** While editing text, Tab moves the bullet
  under the caret one level deeper, beneath the one above it, and Shift+Tab
  moves it back up; select several lines to move them together. This works on
  lists and on bullets you type with "- ". The Typography panel has matching
  Outdent and Indent buttons; with nothing open for editing they apply to the
  whole text box. Tab anywhere else does what it did before. Asked for in
  discussion #368.
- **Save a copy keeps you on the original.** "Save a copy…" writes the copy and
  leaves you editing the file you opened: the toast now says "Copy saved — you
  are still editing the original" instead of "Saved", and the file name, the
  unsaved-changes dot and live sharing stay with the original until you save it.
- **Pasting onto another slide keeps the position.** Copy a logo, a header or
  any element and paste it onto a different slide, and it lands exactly where
  it was. It steps down and right only when it would cover the same element
  (pasting onto the slide you copied from, or pasting twice), so repeated
  pastes still fan out. Reported in #569.
- **The top bar no longer shifts under your pointer.** Each auto-save's
  "Saved" note, and the file name beside the deck title appearing or
  disappearing, used to push the buttons after them sideways — so when you
  pressed Undo a few times in a row, a click could land on Redo instead. The
  note now shows over the end of the title, and the file name keeps its place.
  Reported in #546.
- **Connectors in decks written outside the editor now attach.** A deck made
  by hand or by an AI agent can name the two elements a connector joins
  without giving it the right endpoints. Until now only the slide on screen was
  ever re-routed, and only after an edit, so a connector on any other slide sat
  wherever the file put it — in the thumbnails, the slideshow and the PDF. Every
  slide's connectors now land on their elements' borders as the deck opens, or
  is replaced from JSON. Doing so is not an edit: the deck is not marked unsaved
  and there is nothing to undo. (#493)
- **A table with rounded corners no longer hides rows.** When a rounded
  table's rows needed more height than its box, the rows past the bottom were
  cut off with nothing to say so. They now show, as they always did for a table
  without rounded corners, and the corners sit on the table's real bottom.
  Checking a deck (`bento check`, `validate()`) reports a new `table-overflow`
  warning with how many pixels the box is short. Reported in #494.
- **The Appearance menu no longer offers a font weight.** In About, the
  light-theme choice was translated as the font weight with the same English
  name, so it read "Fino" in Portuguese, "Fin" in French and "Leicht" in German.
  It now reads "Light mode" and "Dark mode", in every language.
- **Portuguese is Brazilian throughout.** Strings added since the Portuguese
  catalog arrived had drifted into European Portuguese ("ficheiro", "guardar",
  "diapositivo", "ecrã", "palavra-passe"). They now match the rest of slides'
  pt-BR ("arquivo", "salvar", "slide", "tela", "senha").
- **You're told when a deck has no crash backup.** Opened through bento/home,
  a deck's crash-recovery copy is kept by the app; when a deck is too large for
  it, the editor now says "Crash recovery is off for this deck — it’s too large
  to keep a backup copy. Save often." once, where the save status shows, and
  the unsaved-changes dot stops saying your work is kept in this browser.
  Encrypted decks are never backed up there, so they never show it.
- **Save a copy no longer makes the original forget its file.** After "Save a
  copy…", the next ⌘S could ask where to save again, or write the copy instead
  of the file you were working in. It now saves the original, in place, with no
  picker (#556, #696).
- **A recovered copy that looks older says so.** When the crash-recovery copy
  this browser kept is older than the file you just opened, the banner now
  warns "This recovered copy looks older than the file you opened. Keep the
  file unless you know it’s newer.", with "Keep the file" as the default and
  "Restore anyway" beside it. Keeping the file leaves the recovered copy in
  place rather than deleting it, because the two times can come from different
  devices' clocks.
- **Count-up leaves versions and addresses alone.** On a text box that counts
  up, a run of digits that isn't a number — a version like `1.2.3`, an address
  like `192.168.1.1` — used to be animated too and settle rewritten (`1.2.3`
  became `12.3`). It now stays exactly as typed while the real numbers beside
  it count up. As before, `12.500` counts as twelve point five and
  `1.250.000` as one million two hundred and fifty thousand (#584).
- **Typing after inline code at the end of a line is plain text again.** In a
  text box that already ended a line with `code` — one you saved and reopened,
  or pasted — the caret could only sit inside the code, so everything typed at
  the end of that line became code too, and no key got you out. Reported in
  discussion #626.
- **The text cursor shows at the start of a line.** While editing a text
  box, the cursor at the very beginning of a line was hidden under the blue
  editing frame and the selection box's edge. The frame now sits a few pixels
  outside the text, and the selection box steps aside while you type, so the
  cursor is visible wherever it is. The text itself does not move. Reported
  in #547.

## [1.2.7] — 2026-10-11

- **One page for PowerPoint, in and out: bento.page/convert.** Drop a
  `.pptx` to open it as a bento/slides deck, or drop a bento/slides deck (or
  its document JSON) to save it as PowerPoint. The page detects what you
  dropped and offers what it can become; there's a sample deck to try. As
  before, nothing is uploaded: the conversion runs in your browser, and the
  page only downloads the signed bento/slides release when it makes a deck.
  bento.page/import now opens this page, so its links keep working. In
  slides, the Save menu has both ways in: "Import PowerPoint…" opens the page
  ready for a .pptx, and "Export for PowerPoint…" opens it for this deck's
  saved file.
- **Saving as PowerPoint keeps more of your deck.** Speaker notes, links,
  tables, charts, pictures and hidden slides come across, and now code
  blocks too (as editable text in Consolas, indentation kept) and embedded
  documents (as a picture of what they show). WebP pictures are converted to
  PNG on bento.page/convert. Interactive states come along as hidden slides
  that their links lead to (untick the box on the page, or pass `--no-states`,
  to leave them out). After each conversion you get a list of
  what was approximated or left out, and on which slides: animations show
  their final frame, Morph becomes a plain cut, formulas stay as their LaTeX
  source, and code loses its syntax colours. Page numbers stay right after
  hidden slides. Every export is checked before it is written, so you never
  get a file PowerPoint wants to repair. From a terminal:
  `node convert/cli.mjs deck.bento.html --to pptx` (with `--no-states` and
  `--report r.json`). Export is a page, a library and a command-line tool
  rather than a button in the app, so every shared file stays small and the
  app stays focused.
- **Security: update this file. This release closes further issues found in
  our own review.** None needs anything from you beyond updating, except one
  step if you share decks live: **open each shared deck after updating and use
  Reset access once.**
  - **Anyone with a read-only copy of a live deck could recover the keys of
    the person who shared it.** A live deck stores a snapshot for people who
    join later, and that snapshot included the sharing keys of the device that
    wrote it; for the owner, the key that lets someone invite and remove
    people. It was encrypted, but with the key every viewer has. Snapshots now
    carry the deck's content only.
  - **Someone in a live session could change a deck's sharing settings for
    everyone.** An edit from a collaborator, or from another page open in the
    same browser, could replace a deck's room and keys, change its identity, or
    switch it to read-only or template, and your next save kept the change.
    Bento now never accepts those settings from anyone else.
  - **An audience copy, or copied slides, could carry the keys of a deck
    embedded in your deck.** When a deck contains another live deck as an
    embed, the audience hand-out, the live show, and copying slides to the
    clipboard included that embedded deck's keys, not just its content. Your
    own deck's keys were never included. They now carry the embedded deck's
    content only, however deeply embeds are nested.
  - **Why Reset access matters:** updating stops new copies carrying keys; it
    can't take back keys already received. Reset access issues new ones, and
    also discards any sharing change someone else made to your file. If you
    presented or handed out a deck that embeds another live deck, reset access
    on that embedded deck too.
- **An edit made while the deck is saving is no longer marked saved.** Saving
  takes a moment, and an edit made in that moment — by you, or by someone in a
  live session — used to be shown as saved while the file on disk was still
  missing it. The unsaved-changes dot now goes out only when the file holds
  exactly what is on screen; otherwise it stays on and the next save (or
  auto-save) writes the edit. ⌘S, auto-save and "Update this file" also wait
  for each other instead of writing the file at the same time.
- **Turn text into code without leaving the text box.** Type a fenced block
  — a line of three backticks (optionally with a language, like ```` ```js ````
  or ```` ```python ````), your code, and a closing line of three backticks —
  and when you finish editing it becomes a real Code element: highlighted,
  with its language set, and able to morph between slides. If the box held
  only the fence it turns into the Code element in place; text above or below
  stays as text boxes stacked around it. Pasting fenced text works the same,
  into a text box or straight onto the slide. Backticks inside the code are
  kept as typed, and an unclosed fence stays plain text. You can also select
  one or more lines and press `` ` `` to set them in code style; press it
  again to undo that.
- **Ghost Cut: move elements with ⇧⌘X (Ctrl+Shift+X).** The selection fades
  where it stands instead of disappearing; paste moves it to the pointer — on
  this slide or another — keeping it the same element, in one undoable step.
  Escape puts it back. It is also copied, so pasting in another deck works as
  after ⌘C. Plain ⌘X is unchanged. Thanks to senthan-07 (#679).
- **Long speaker notes scroll in presenter view.** Notes that are taller than
  the space beside the current and next slides now get their own vertical
  scrollbar instead of being cut off.
- **Dollar amounts next to escaped dollars stay text.** In a line like
  "$10, and \$x\$", the first dollar could pair with an escaped one and the
  words between were treated as a formula: the editor flagged them as a
  formula that failed to render. An escaped `\$` now never opens or closes a
  formula, inline or display, while an escaped dollar inside a formula still
  belongs to it.
- **Copy several slides at once.** With several slides selected in the
  sidebar, ⌘C (or Copy in the context menu) now copies all of them, in deck
  order, ready to paste into any deck; it used to copy only the current
  slide. Interactive states stay behind for now, since a pasted state would
  arrive as an ordinary slide cut off from its parent. Thanks to tikurahul
  (#615).
- **Screen readers announce what each Save-as and Share command does.** The
  menus keep one-line rows with the description on hover, and the same text
  is now read out as the command's description; the Save-as list scrolls when
  a short window cannot hold it. The Share menu's actions are plain rows like
  Save as, rather than a stack of boxed buttons. Dialog
  titles are a little smaller (17px), keyboard shortcuts in the help sheet are
  set in the interface font and line up on the right, and keyboard focus
  draws a clear amber ring. Also fixed: the Save caret's ▾ vanished at
  medium window widths, rows in the phone ⋯ menu were centred, and menus in
  the dark theme cast a navy shadow that did not show.
- **Save is the top bar's primary button; the bar's other buttons line up.**
  Save and its save-as caret are now filled with the text colour, like the
  primary buttons in dialogs, in light and dark themes. The amber
  unsaved-changes dot has a dark ring so it still shows on the light fill of
  the dark theme. The ? help button is now the same 36×30 as its neighbours
  (it was 28×29). The bento/slides wordmark is a real button: it can be
  reached with Tab, Enter opens About, screen readers name it, and on a phone
  it is a 44px target. Switching the interface language no longer leaves the
  old top bar's resize listener, size observer and menu listeners running
  behind the new one. Found by spaces' top-bar parity check (#567).

## [1.2.6] — 2026-10-04

- **Open a PowerPoint deck in Bento: bento.page/import.** Drop a `.pptx` on
  the page and get back a `.bento.html` deck you can edit and present. The
  conversion runs in your browser and the deck is never uploaded. The page
  fetches only the current signed slides release to build on, checks its
  signature and fingerprint, and refuses anything that fails. Before you
  download, it shows what was carried over, what was approximated and what
  was left out. Tables and charts become marked placeholders for now.
  The same conversion runs from a terminal as
  `node convert/cli.mjs deck.pptx`.
- **Save as → Import PowerPoint…** The Save-as menu has an entry next to
  Replace from JSON that opens that importer (bento.page/import) in a new tab.
  It needs an internet connection, and the entry's tooltip says so.
- **Security: update this file. This release closes further issues, one
  reported to us and one found in our own review.** None needs anything from
  you beyond updating.
  - **A deck could make your browser contact a website when you opened it.** A
    slide's background, or the font settings stored in a deck, could name a web
    address, and the browser fetched it as the deck was shown. Whoever sent you
    the deck could learn that you opened it, when, and from which IP address.
    Nothing in the deck was sent and no code ran. Opening a file, Replace from
    JSON and `loadDoc` now check those settings: colours and fonts embedded
    in the deck still work, and an outside address is removed. A deck made in a newer version of Bento still keeps everything
    that version added. Reported by skeletonsec
    ([GHSA-pq7f-rx54-wpf6](https://github.com/nyblnet/bento/security/advisories/GHSA-pq7f-rx54-wpf6),
    [GHSA-74q9-whx3-jm98](https://github.com/nyblnet/bento/security/advisories/GHSA-74q9-whx3-jm98)).
  - **Replace from JSON could attach your deck to another deck's saved
    history.** The pasted JSON carried its own document identity, and the open
    deck took it on. Bento files opened from your computer share one browser
    storage area, so JSON made for the purpose could point your deck at another
    deck's "Restore unsaved changes" copy and version history, and your deck
    lost track of its own. Replace from JSON and `loadDoc` now replace the
    content only: the open deck keeps its own identity and sharing settings.
- **Undo can no longer reverse Stop sharing, Reset access or Duplicate as new
  deck.** Undoing an edit made before one of those used to bring back the old
  sharing settings, which could restore access you had just removed from a
  collaborator. **If you have used Reset access on a shared deck, update and
  then reset access again** to be sure the change stuck.
- **A hand-written or AI-written deck no longer gets stuck on the loading
  screen.** A document that left out a required part — the theme, the page
  size, a slide's background, or an element's content — opened to the splash
  screen and stayed there. It now opens: the missing parts take the editor's
  defaults, anything that was given is kept, and an element with nothing to
  show is left out.
- **A view-only or audience copy opened inside the editor stays view-only.**
  Dropping an audience copy (the hand-out for a live show) onto an open deck,
  or loading one by script, used to offer "Invite to edit…", "Go live" and
  "Reset access…" and call you an Editor; a read-only copy opened the same way
  could be edited. Both are now locked, the same as when you open them
  directly. The live session never accepted their changes; now the editor
  agrees.
- **Pictures a collaborator adds now appear in a read-only live copy.** Large
  pictures travel through the live session separately from the deck, and a
  read-only viewer showed them as blank boxes. They now load like everything
  else.
- **A copy edited offline catches up every tab opened later.** When a copy
  you edited offline reconnected, its changes reached the collaborators online
  at that moment; a tab opened afterwards on the same computer could miss them.
  It now receives them too.

## [1.2.5] — 2026-09-28

- **Security: update this file. This release closes three security issues
  found in our own review.** None needs anything from you beyond updating.
  - **A slide could quietly phone home when opened.** A deck carrying a vector
    drawing could, through a corner of the styling it is allowed to use, make
    your browser fetch a web address the author chose the moment the slide was
    shown — a silent read receipt with your IP and the time you opened it, the
    very thing a self-contained file is meant not to do. No code ran and
    nothing looked wrong on screen; every route that carries a drawing (a
    mailed file, a paste, a live edit) could carry it. Drawing styles are now
    checked by the browser's own parser instead of by pattern-matching, so the
    disguises that slipped past — an address written with escape codes, or as
    one of CSS's image functions — no longer do.
  - **Another local file could hijack "Restore your unsaved changes."** On a
    desktop browser, local files opened from disk share one storage area (the
    same quirk behind the 1.2.2 fix). A malicious `.bento.html` opened from
    disk could plant a fake recovery snapshot for one of your decks; the next
    time you opened that deck, the "Restore your unsaved changes?" prompt would
    offer it, and restoring it could move the deck into a live session the
    attacker controlled — later edits syncing to them, their keys written into
    your file on save. Restored snapshots now pass through the same safety
    check as pasted JSON, and the deck's identity and live-session keys always
    come from the real file, never from a snapshot.
  - **A malformed Office file could freeze the tab.** Importing a crafted
    `.pptx` or `.xlsx` (bento/slides' import page, bento/dash's spreadsheet
    import) could exhaust memory and hang the browser: a tiny compressed part
    that expands without bound. Imports now stop unpacking a part the moment it
    grows past its declared size, so a decompression bomb is refused instead of
    swallowing the tab.
- **Orange text can be read in dark mode again.** The armed comment tool, the
  tick beside your language, your own name in a comment thread and the labels
  on slide and point comments were drawn in a dark brown meant for text on the
  orange, on dark panels where it all but vanished. They now use a lighter
  gold, and the comment labels on a slide carry a soft halo so they read on
  any slide, light or dark, in either theme.

## [1.2.4] — 2026-09-25

- **Formulas that stayed as raw text now render.** 1.2.0 replaced the maths
  engine with a smaller one of our own, and a whole set of everyday LaTeX fell
  back to raw text: `\frac12`, `\over` and `\choose`, `\pmod`, `\middle|`,
  `\colon`, `\xrightarrow`, `\substack`, `\cfrac`, `\operatorname*`, `\tag`,
  `\hspace` and the other spacing commands, `\rm`/`\bf` switches, `gather`,
  `split`, `multline` and `alignat`, and symbols like `\leqslant`, `\nmid`
  and `\checkmark`. All of these render now. `\tag{1}` shows as a "(1)" label
  after the formula, not pushed to the right margin, and `\notag` and
  `\vspace` render as nothing. Formulas can also be written between `\( … \)`
  (inline) and `\[ … \]` (display), the form ChatGPT, Claude and most
  Markdown produce, and a `$$ … $$` or `\[ … \]` formula may run over several
  lines of a text box. In the editor, a formula that still does not render
  gets a faint dotted underline, with a tooltip naming the command it did not
  know. The underline only appears while editing, never in the show, in print
  or in the saved file. Pasting or editing a formula no longer drops the
  backslash from `\_`. Reported in #540.
- **Maths covers the rest of LaTeX; aligned and cases now line up as TeX sets
  them.** After the fix for #540,
  a check against the old engine's whole vocabulary found about a hundred
  more commonly typed commands that still showed as raw text: long and
  vertical arrows (`\Longrightarrow`, `\Uparrow`, `\rightleftharpoons`),
  `\odot`, `\preceq`, `\triangleq`, `\varpi`, `\imath`, `\oiint`, `\coth`,
  `\argmax`, card suits, `\pounds` and many more. Every one renders now, along
  with `\hphantom`, `\smash`, `\llap`, `\sideset`, starred matrices,
  `rcases`/`dcases`, `\fbox`, `\colorbox`, `\bcancel`, `\large`/`\small`,
  `\bold`, `\Bbb` and `\textsc`, symbols typed directly (`∈`, `≤`), and
  line breaks written straight into a display formula (`a = b \\ c = d`,
  which chat assistants produce), now stacked on separate lines.
  - **`aligned` now aligns.** The equals signs in an `aligned` block line up
    and `cases` columns sit to the left, the way TeX sets them. Until now
    every column was centred. **Existing decks that use `aligned` or `cases`
    change alignment when they update to this version.**
  - **One unknown command no longer loses the formula.** The rest renders
    and the unknown command shows as its own name in red, so an audience sees
    the maths, not a line of raw LaTeX. In the editor the formula still gets
    the "Not rendered" hint naming the command.
  - **Your own macros:** `\newcommand`, `\renewcommand`, `\def` and
    `\DeclareMathOperator` work inside the formula that defines them.
  - **Physics and chemistry:** the physics package (`\dv`, `\pdv`, `\abs`,
    `\norm`, `\bra`, `\ket`, `\qty`, `\grad` and the rest) and mhchem's
    `\ce{…}` and `\pu{…}` (formulas, charges, states, hydrates, reaction arrows
    with labels, units, dashed bonds).
  - **Tables in formulas get their lines back.** Since 1.2.0 an `array`'s
    column bars (`|`, dashed `:`, double `||`) and its `\hline` /
    `\hdashline` rules were silently dropped; they are drawn again, exactly
    as before 1.2.0.
  - **Commutative diagrams** (`\begin{CD} A @>f>> B … \end{CD}`), long
    division (`\longdiv`), the actuarial angle (`\angl`) and `\reflectbox`.
    Together with the above, every command and environment the pre-1.2.0
    engine knew now renders.
  - **Labelled arrows stretch to their label.** In Chrome, `\xrightarrow`,
    `\xleftrightarrow`, `\xmapsto`, `\xlongequal`, the equilibrium arrows and
    `\overrightarrow` used to keep their natural length under a long label or
    a long base; they now span it. Screen readers still hear the arrow.
- **Embedded fonts show up after "Replace from JSON".** Rahul Ravikumar (#516)
  found that a deck loaded through Replace from JSON could keep showing
  fallback fonts instead of the ones embedded in it (every time, for a font
  used by code snippets) and fixed it by refreshing the fonts whenever the
  document changes. Building on that, a font you remove from the deck now
  disappears, undo and redo bring fonts back and forth, replacing a font's
  file takes effect, and ordinary edits no longer re-apply every embedded
  font.
- **Collaborators stop flickering in and out.** A person whose tab was in the
  background appeared to leave and rejoin about once a minute: a browser slows a
  hidden tab's timers to roughly one tick a minute, so their "still here" beat
  arrived later than the 13-second window that decided who was present. The
  window is now long enough to cover a throttled tab, a tab sends its beat the
  moment it comes back to the foreground, and a backgrounded collaborator now
  shows as away rather than vanishing.
- **A deck with lots of small images can be shared live.** Sharing sends big
  pictures separately from the document, but only ones over about 64 KB — so a
  deck with many smaller images (a wall of icons, say) could still add up to
  more than a live session's frame could carry. Those now travel separately
  too, largest first, once the pictures kept in the document pass a
  quarter-megabyte together.
- **A deck opened from the web or the Bento apps remembers where it is
  saved.** Chrome will not let any app hold a standing grant to the Downloads
  or Documents folders, so a deck kept there used to show the full save dialog
  on every reopen. Bento now remembers the file itself: the first ⌘S after you
  reopen asks once — Chrome offers "Allow on every visit" — and after that it
  saves silently in place, like a deck that never left. Move or delete the
  file and it simply asks again. This is for a deck opened from a real web
  address or through the iOS, Android or browser-extension apps; a deck opened
  straight from disk keeps asking each time, by the same rule that isolates
  local files from each other.

## [1.2.3] — 2026-09-19

- **Select several slides in the sidebar and move them together.** ⌘/Ctrl-click
  adds a slide to the selection, ⇧-click selects a range from the current one,
  and dragging any selected slide moves the whole selection as a block, in its
  order, as one undoable step; Delete removes the selection with the usual
  warning about states and links. A slide's interactive states now travel with
  it when it is dragged — before this a moved slide left its states behind,
  nested under whatever slide was now before them. Asked for in discussion
  #514.

## [1.2.2] — 2026-09-19

- **Security: update this file. Another local file could read this deck's
  collaboration keys, and steer where it looks for updates.** On a desktop
  browser, a deck opened straight from disk (a `file://` page) shares one
  storage area with every other local Bento file the user opens — a quirk of
  how browsers treat local files. A malicious `.bento.html` opened from disk
  could read the auto-save store and lift a shared deck's room keys (read and
  write access to that live session), and could plant the address this app
  checks for updates, sync, and language packs so the next deck contacted a
  server of its choosing (signed-update verification still blocked any
  unsigned build). Auto-save now stores document content only — never the
  collaboration keys — and those addresses are honoured only from a real web
  origin, never a local file. **The iOS and Android apps were never affected**
  — each document already runs in its own isolated origin. Affects desktop
  browsers opening a local file, with or without the extension.

- **A deck full of photos can be shared live again.** A deck whose pictures
  were each under the sharing limit but together came to more than about a
  megabyte could not be shared at all — the copy a joining collaborator
  receives was sent as one oversize frame the relay refused. Each picture
  already travelled separately when it changed; that copy now does the same,
  so the deck shares no matter how many photos it holds.
- **When a deck is too large to share live, the message says so.** A refused
  whole-deck checkpoint used to read as "that change is too large (about 1 MB
  max)", blaming an edit that was fine. It now says the deck is too large to
  share in one piece, and the Share panel shows how many pictures are still
  uploading while a live session catches up.
- **Compress the pictures already in a deck.** 1.2.0 shrinks a photo as you
  insert it; a deck made before that still carries its photos at full size.
  About ▸ *Compress pictures in this deck…* runs every picture through the
  same rules — 2560 px at most, photos re-encoded, screenshots and logos left
  lossless — shows the measured total first ("3 pictures · 71.5 MB → 1.6 MB")
  and applies it as one undoable step. A picture that is already a JPEG or
  WebP within the cap is left alone, so running it twice changes nothing.
  In a live session the new bytes are shared like any other change.
- **"Joined" and "left" are said once per real arrival and departure.** A
  collaborator who switched to another tab for a few minutes was announced
  as leaving and joining once a minute, to everyone in the room, while
  doing nothing: browsers slow a hidden tab's timers to once a minute, so
  their presence heartbeat arrived late, the room dropped them, and the next
  beat brought them back. A departure is now announced only once it has
  lasted, and a return within a few minutes is not a new arrival. The avatar
  strip still follows presence exactly; this changes only what gets said.
- **Publishing a release checks the GitHub account first, so the site can no
  longer go live while the release fails.**

## [1.2.1] — 2026-09-17

- **Pasting into a table cell lands once.** Edit a cell, leave it unchanged,
  edit it again — each visit quietly added another set of keystroke and paste
  handlers to the same cell, so a later paste landed once per visit (four
  visits, four copies; the same could happen to a text box). Each edit now
  takes its handlers with it when it ends. Found by the maintainer, copying
  an asset code between cells.
- **Pasting keeps the formatting.** Copy bold, italic or a list from one text
  box and paste it into another, or into a table cell, and it arrives as it
  was — the paste used to read only the plain-text copy and rebuild from
  that. What arrives goes through the same checker as every other piece of
  text: no styles, no scripts, no handlers, a link only if it is a web
  address. Plain text pasted from elsewhere still converts its markdown.
  Reported by Hermholtz (#503).
- **A long bullet wraps under its text.** Typing `- ` makes a bullet as you
  type; when you finish editing, those lines become a real list, so a bullet
  that runs onto a second line indents that line under the first word, not
  under the dot — and an indented `- ` nests. Lists you made from the
  formatting bar are untouched. Reported by Hermholtz (#502).
- **A typed bullet keeps its space.** Typing `- ` made the bullet, but the
  next letter landed right against it — the space after the glyph was a
  plain space at the end of the line, which the browser treats as nothing and
  the next keystroke replaced. It is a non-breaking space now, for top-level
  and indented bullets alike, typed or pasted. Reported by Hermholtz (#501).
- **The Layers list stays put.** It sat at the top of the panel with nothing
  selected and at the bottom once something was, so every click on the canvas
  moved it; and it rebuilt itself on every frame of a drag, so it flickered
  and lost its scroll while you moved things. It has one home now, first in
  the panel whatever is selected, and it only redraws when the order, the
  members or a label actually change — a move, a resize or a click never
  touches it. Reported by the maintainer.

## [1.2.0] — 2026-09-16

- **A deck opens inside Teams and SharePoint again.** Their viewer refuses
  the way 1.1.0's file started itself (a script loaded from a `blob:` URL).
  The file now starts the way nothing refuses: the runtime is inserted as an
  inline script first, and only if a policy turns that down does it fall
  back to `new Function`, then to the blob import — measured in Teams with
  seven variants. Inside such a viewer the frame has no storage, so
  autosave and preferences do not persist there, and its policy blocks every
  connection — so inside an embedded view the app makes no request at all:
  no update check at launch, no language-pack listing, no live-session
  socket; the About dialog says so. The deck itself opens, presents and
  saves.
- **Maths is Bento's own now, and it reads Typst.** Formulas in text used to
  go through Temml, a 64 KB library that every saved deck carried. A small
  engine of our own (slides/src/maths, about 8 KB) renders them instead, so
  every file you save is about 78 KB smaller, and nothing in the file changes:
  a formula is still the `$…$` source you typed. Measured against Temml on 91
  formulas, from our own decks and from Temml's own list of supported
  functions: 97.8% render pixel-identical, and the rest are places where
  Temml drew nothing on Chrome — `\overline` and `\underline` now draw their
  rule. New: Typst maths, asked for by thimotedupuch (#358) — write
  `$typst: a/b$` (or `$$typst: …$$`) and the formula is read as Typst:
  `sqrt(x)`, `sum_(i=1)^n`, `mat(a, b; c, d)`, `cases(…)`, `"if" x`. A plain
  `$…$` is LaTeX as before. Not covered, for now: `\substack`, `\xrightarrow`,
  chemistry (`\ce`), `\tag` and `\hline`; a formula using them shows as
  typed, the way any TeX Temml refused always has.
- **Slides export as images.** Save ▾ *Export slides as images…* writes
  this slide, or every slide in the show, as PNG or JPEG at 1× or 2× — one
  file per page, named after the deck (`My_Deck-page-01.png`), hidden slides
  and interactive states left out the way a PDF leaves them out. Chromium
  asks for a folder and writes the pages into it; other browsers get one
  download per page; Safari can export the current slide. The picture is the
  deck's own render — its fonts, gradients and shapes — with charts and media
  as stills and web-linked images blank, since a file cannot fetch. No ZIP,
  no second renderer: about four kilobytes of runtime. Asked for by den-sv
  (#243, #261); the shape follows lazyeo's #306, kept to the thin half —
  the heavier converter belongs to bento/convert.
- **A Layers list.** The Slide panel now opens with *Layers*: every element
  on the slide, top of the stack first, with a glyph and a short label (the
  text's first words, or the kind). Click a row to select, shift-click to add,
  drag a row to move it up or down the stack, or use ⌘↑ and ⌘↓ with the list
  focused. With an element selected the same list closes its panel, so the
  highlighted row is never far. Nothing new in the file: the list is a view
  onto the order the four Order buttons (front, forward, backward, back) have
  moved elements through since 1.0, and a row dropped somewhere lands exactly
  where those buttons would put it. Asked for by Li Wei in discussion #371.
- **A deck can be written the short way.** An AI agent writing a deck used
  to spend most of its output on fields nobody chose — rotation 0, opacity 1,
  the font stack, weight 400, centre, middle, line height 1.25, on every
  element. A document marked `"compact": true` may leave all of that out and
  gets it back on load, filled from the same defaults the editor uses when
  you insert an element; `elements` may nest arrays, and an element without
  an id gets one minted from its slide and position, the same every time.
  *Save ▾ Copy compact JSON (for agents)* and `window.bento.compact()` hand
  a deck back in that shape; *Replace from JSON…* and `loadDoc` take it. The
  saved file is unchanged — always full, so nothing older is affected.
  Measured: 12–14% off a designed deck's JSON, about 3× off a deck written
  the compact way. Asked for, with a working proof of concept, by
  benedictjohannes (#411, #422); the nested arrays and the flattening come
  from that proof.
- **The short way, round two: text sizes itself, markdown is accepted, and
  a load says what it dropped.** In a compact document a text element may
  leave `h` out (or say `"auto"`): the box is sized to its text on load,
  with the deck's real fonts — the same measurement as *Fit height to text*.
  A text element may carry `md` instead of `html` and it converts exactly as
  pasted markdown does (bold, italic, code, strike, bullets and sub-bullets,
  links). And `window.bento.loadDoc` now returns a report: every key the
  safety check discarded, with its path and the reason (`/slides/0/elements/2/fontSze:
  unknown key`), how many fields were filled in, and `validate()`'s findings
  — so an agent's loop is load, read, fix, load again, instead of guessing
  why a field vanished. *Replace from JSON…* summarises the same report in a
  toast and logs it. Three agent-written decks are checked in and load clean
  in CI.
- **An agent can place a slide by layout and role.** In the compact form a
  slide may say `"layout": "title-body"` and its elements carry a `role`
  (`title`, `body`, `subtitle`, `kicker`, `quote`, `attribution`, `image`,
  `card1`…) instead of coordinates and typography: the layout's frames and
  type are used, the same way *Apply layout* fills a slide in the editor, and
  slides born from the same layout still morph their chrome. Several `body`
  paragraphs stack into the slot, each sized to its text; an element that
  carries its own `x y w h` is placed as given. Four new built-in layouts —
  *Three cards*, *Quote*, *Image left*, *Image right* — appear in the layout
  picker for everyone, next to the five that were there. The file on disk is
  unchanged: the layout is applied on load, and what is saved is the placed
  slide.
- **`bento check`: an agent can look at what it wrote.** `node
  scripts/bento-check.mjs deck.bento.html` loads the deck in headless Chrome
  and prints what the editor would otherwise keep to itself — text that
  overflows its box (and by how many pixels), elements off the canvas, dead
  links, effects that can never run — by slide, with element ids; `--png out/`
  adds one PNG per slide through the same render path as *Export slides as
  images*, and a contact sheet of the whole deck in one picture; `--json` for
  scripts, `--fail-on warning` for a strict exit code. A document JSON works
  as input too, checked inside the built shell. The other half of the agent
  loop that `AGENTS.md` describes: write, check, fix, check again.
- **The format has a schema, and every file says where it is.** A JSON
  Schema for the bento/slides document is generated from the same tables the
  app uses to check what it loads, so it cannot describe a deck the app would
  refuse. It is published at `https://bento.page/schema/slides.json` (and a
  version-pinned copy beside it), returned by `window.bento.schema()` in a
  running file, listed in `https://bento.page/llms.txt` for AI agents, and
  named in the Tooling comment at the top of every deck. A deck that carries
  `"$schema"` at the top validates in any schema-aware editor; the app ignores
  the key. Runtime cost: about 2.6 KB in the shell.
- **A saved deck names its schema.** The first key of the saved JSON is now
  `"$schema": "https://bento.page/schema/slides.json"` — 50 bytes, so a
  reader with only the file in hand knows the format. Older versions keep the
  key and write it back unchanged; nothing fetches it.
- **Connectors for diagrams.** Three asks from xairy, in one go. A
  *Curved connector* (#302): a curve that sticks to the elements at its ends
  and re-routes when they move, like the straight Connector, and carries a
  tip that points the way the curve arrives rather than along the chord; any
  open curved line can take tips now. Seven more tip styles (#303): open
  arrow, triangle, hollow triangle, diamond, hollow diamond, square, hollow
  circle — a hollow head stops the line at its back edge, so nothing shows
  through. A *Double arrow* shape (#304): the solid arrow with a head at both
  ends; and a line has always taken an arrowhead at each end through its
  start and end tips. Sticking (#301) has been in since 1.0.2. Old decks are
  untouched: the original tips keep their exact geometry. A deck that uses
  the new tips opens in 1.1.0 and older, but those shells draw a bar where a
  new tip should be; a double arrow shows there as a single one.
- **A picture can be moved and zoomed inside its frame.** Double-click an
  image and the frame becomes a window onto the whole picture: drag to choose
  which part shows, scroll or pinch to zoom in, Enter to keep it, Esc to put
  it back. The Crop section of the image panel has the zoom as a number and a
  way back to the whole picture. The crop is one small optional field on the
  image; a deck opened in an older version shows the cover-fitted picture,
  never a blank frame. Canvas, thumbnails, the show, print and file-manager
  previews all show the same crop, and a morph between two cropped copies of
  a picture glides between them. Asked for in discussion #319 by morreau.
- **A pasted photo no longer costs megabytes.** Insert or paste a picture
  and it is stored at slide resolution — the long edge capped at 2560 px,
  crisp on a 4K projector — and photos are re-encoded as JPEG, so a phone
  photo adds a few hundred KB to the file instead of three or four MB.
  Screenshots, logos, charts and anything with transparency are only
  downscaled, never made lossy, so text in them stays sharp; SVG and GIF are
  left alone; and when re-encoding would not save at least a fifth, the
  original bytes are kept. When the saving is worth mentioning a toast says
  so ("Photo stored at 2560 px — 3.8 MB → 410 KB"). The picture panel shows
  what is stored and offers *Replace file (original size)…* for the times
  you want every pixel; *Shrink photos on insert* in the About dialog turns
  it off for this browser. Nothing in an existing deck changes until you
  insert something new. The file itself is untouched: a picture is still a
  picture.
- **An image can drop its aspect ratio, and the properties panel stays
  where you left it.** Contributed by 1eevy (#372). Images gain a *Keep
  aspect ratio* switch in the Fit & corners section, on by default: turn it
  off and width and height resize independently (the image stretches to
  fill); Shift is the one-drag exception in either direction, as it always
  was. Turning it back on keeps the shape the image has at that moment. And
  changing a control near the bottom of the properties panel no longer throws
  the panel back to the top. The same PR proposed editable template pages
  with locked furniture and a save-time asset compactor; the compactor's job
  landed as #447/#476, and locked furniture is a design question for a
  discussion rather than a change to how layouts work.
- **A date can pin its format, and fields are one click away.** `{{date}}`
  and `{{time}}` have resolved in text since 0.9.12, but they followed the
  viewer's locale — an author could not say M/D/YY and have every viewer see
  it — and nothing in the editor said the tokens existed. Now
  `{{date:M/D/YY}}`, `{{date:D MMMM YYYY}}`, `{{time:h:mm a}}` pin the
  shape (`YYYY YY MMMM MMM MM M DD D HH H hh h mm ss A a`; a word in
  `[brackets]` stays literal; month names still come in the viewer's
  language), and the Text panel gains a *Field* picker that drops a page
  number, date, time, title or document property into the text — the date
  and time entries show today in each shape so the choice is made by eye.
  Bare `{{date}}` is unchanged. Asked for in discussion #381 by Jef Ducon.
- **Every file is about 38 KB smaller.** The runtime's two compressed blocks
  used to be base64; they are now base86 — 86 printable characters chosen so
  the text can never close or comment out the block that carries it — which
  is 6.25% denser (4 bytes in 5 characters instead of 3 in 4). Measured on
  the release shell: 699,847 → 661,768 bytes. Older versions keep opening
  their own files; this one still reads theirs. The new decoder is also
  quicker than the old `atob` path (11 ms against 47 for the runtime).
- **A deck opened in a background tab is ready when you switch to it.** The
  compressed file used to finish starting in a later task and hold its
  splash on a timer — in a tab that was not visible (or a viewer rendering
  the file off-screen for a preview card) timers are throttled and frames
  never come, so the editor sat behind the splash until the tab was looked
  at. The runtime now unpacks and starts inside the file's own script,
  before the page is even "loaded", and a hidden document drops the splash
  the moment the editor exists; visible, the brand moment is held for at
  most 0.8 s and never waits on its own fade.
- **A web link whose address contains a dollar sign works again.** Since
  links arrived, an address like `…/$a$b` had its two dollars read as a
  formula and the link broke; formulas are now looked for in the text only,
  never inside a tag.
- **A pasted code snippet keeps its code.** The table the app uses to know
  an element's fields had no entry for the code element, so a pasted or loaded
  code block kept its box but lost its content, grammar and theme — an empty
  snippet — and `validate()` did not know its fields. Found while building
  the schema from that table; fixed.
- **A plain Save drops unused images too.** 1.1.0 promised that a save
  leaves out every image nothing in the deck refers to, and it did — on
  every path except the one most people use. ⌘S and the Save button write
  through a different route, and the clean-up never ran there, so a deleted
  screenshot stayed in the file. It runs on every way of saving now.
  Reported again, with a step-by-step, by charlycoste (#442, fixed in #476).
- **Every language pack is complete.** The 22 downloadable packs had fallen
  to 91% of the interface — the formatting bar, the context menu, the canvas
  help, hidden slides, appearance, and the whole live-broadcast surface
  showed in English. All 22 carry every string again.
- **One brand yellow.** Ten places in the editor chrome — the speaker view's
  timer, buttons and current thumbnail, the show's link, selection and
  progress colours, the follow chip, and the path editor's anchor dots —
  carried their own copy of the accent instead of reading the chrome's
  `--accent` token. They read the token now; nothing looks different. The
  slide-list highlight already did. The deck's own `theme.accent` is a
  separate thing and stays separate: chrome does not recolour per deck.

## [1.1.0] — 2026-09-14

- **Security: update this file. Text in a deck could run code when clicked
  or hovered.** Formatted text — a text box or a table cell — could carry
  script inside an ordinary-looking tag that the checker skipped over, and it
  ran when a reader clicked or moved the mouse across that text, in the editor
  and in the show. A deck or a pasted clip from someone else was enough;
  nothing looked wrong on screen. As with 1.0.16, anything running inside the
  page inherits what the page holds — the live-session keys, the local
  autosave copy, write access to the file where the browser grants it. Every
  shell before 1.1.0 is affected. Text is now checked at every nesting depth
  before it renders, and the check is proven by clicking, not by inspection.
- **Live broadcast.** Contributed by Niemes (#293), and shaped together with
  the collaboration work below. *Audience copy…* in the Share menu writes a hand-out
  for a live show: whoever opens it lands straight in the presentation, and
  while you are **Live** (a toggle in the speaker view, off every time you
  present) their slide follows yours — transitions, morphs, black screen and
  laser included — and the deck itself updates as you edit mid-talk. The copy
  never carries your speaker notes or comments, in the file or on the wire.
  **Lock** holds the audience on your slide; otherwise they can browse and
  snap back. When you end the show the copy is a plain deck of what was
  shown, and it receives nothing between shows: it holds a per-show key, not
  the room key. *Issue new tickets…* makes every copy handed out so far stop
  working. Built on the same end-to-end-encrypted collaboration room as
  everything else — no second channel.
- **A deck can shrink again.** Saving used to keep every image the file had
  ever held: add pictures, delete every slide, save — and the "empty" deck was
  still 20 MB, because deleting an element removed the reference and nothing
  ever removed the bytes. A save now drops the assets nothing on any slide,
  layout, font or code snippet refers to. Undo after a save still brings an
  image back, and the next save keeps it.
- **Code snippets take the deck's colours.** Rahul Ravikumar (#450) added an
  optional code palette to the theme — one colour per kind of token (comments,
  strings, numbers, keywords, calls, punctuation, diff added and removed) — so
  a snippet can match the deck instead of the built-in scheme. A deck without
  one renders exactly as before; the starter deck sets one.
- **Code colours have an editor.** The Theme section gains a *Code colours*
  group — one colour per kind of token (comments, strings, numbers, keywords,
  calls, punctuation, diff added and removed) — so the palette Rahul Ravikumar
  added in #450 no longer needs a JSON round-trip to change. A deck without one
  shows the built-in scheme and keeps rendering exactly as before until you
  change a colour; a deck with one gets a button back to the built-in scheme.
- **Empty accent slots stay out of the way.** Accent 2–6 rows and quick-pick
  swatches appear only when the deck actually sets that slot; a fresh deck no
  longer shows six identical copies of accent 1. The format keeps all six.
- **The layout picker stays on screen.** Johan Høgåsen-Hallesby (#425): with
  a few custom layouts the picker opened above the top of the window and its
  first row hid under the topbar. It now opens beside its button, keeps an
  8px margin from every edge, and scrolls inside itself on a short window.
- **A slide can stay in the show without taking a page number.** Toggle
  *Unnumbered* in the Slide panel: the arrow keys reach the slide as usual,
  but `{{page}}` on it continues the previous slide's number and the total
  does not grow. Build a reveal as three morph steps and the footer reads 18
  three times instead of 18, 19, 20 — or drop in a section card that should
  not count. Asked for in discussion #282 by OuPDO, whose one-slide-per-step
  decks already worked except for that number. Distinct from *Hide slide*,
  which takes a slide out of the walk altogether.
- **Reveal elements one at a time within a slide.** Give an element a *Reveal
  step* in the Presenting section (1, 2, 3…): it is hidden when the slide
  appears and shows on that press of →, running its entrance — a plain fade
  if it has none — and ← hides it again; → moves to the next slide only once
  every step is shown. Elements sharing a step appear together, and arriving
  from the next slide lands with everything revealed, so stepping back
  through a talk retraces it. One slide stays one slide: one page number, one
  morph pairing, one speaker note. The speaker view counts the steps beside
  the slide number, and an audience following a live broadcast follows the
  steps too. A deck opened in an older version shows every element at once.
  The other half of discussion #282, and the one its author wanted more.
- **Reveals are one right-click away.** Select the elements, right-click,
  *Reveal in order*: they are numbered top-to-bottom, then left-to-right, the
  way a reader scans the slide — a bullet list builds down, a row of cards
  builds across. *Reveal together* puts the selection on one step and
  *Remove reveal* shows it with the slide again; the same three sit in the
  panel's Presenting section, for one element or many. Every stepped element
  wears a numbered badge on the canvas — click a badge to move that element
  to the next step — and the badges are editor chrome only: thumbnails, the
  show, print and file-manager previews never carry them. The `?` sheet names
  the entry point. Measured on a fresh deck with no panel open: a reveal is
  three clicks away (click, right-click, *Reveal in order*).
- **Clickable links.** Give any element a *Web link* in the Presenting
  section, or type `[caption](https://…)` in a text box, and clicking it
  during the show opens the page in a new tab — never navigating the deck
  away, never telling the page where it came from. Only `https://` and
  `http://` count as links; anything else stays plain text. In the editor a
  link is just text to edit. Offline mode keeps its promise: links are off
  while it is on. Asked for by Hermholtz (#373, #374, #421).
- **`*` makes a bullet, and bullets can indent.** Typing `* ` at the start
  of a line makes a bullet like `- ` does, and two or more spaces before
  either makes an indented sub-bullet — while typing and when pasting
  markdown. (#255 and #368.)
- **The `?` shortcut list is complete.** It now names black screen (`B`),
  the all-slides grid (`G`), the side-panel toggles (`[` `]`), bold/italic/
  underline, the zoom keys, and the arrow keys' two jobs. (#269.)
- **Embed element.** Johan Høgåsen-Hallesby (#424, landed in #466): a slide can carry an embedded artifact in the shared
  `bento/embed` shape: a static *view* that always paints, in any app and with
  no extra code; an optional source document behind it; and, for a web page,
  an opt-in live frame that loads only while online with offline mode off —
  otherwise the captured view shows. Embedded documents are stripped of
  envelope secrets at the shape gate, and a save keeps an embed's view and
  source (the asset prune learned the new reference form).
- **Files are about 86 KB smaller.** Every saved deck used to carry the two
  built-in typefaces (Fraunces and Instrument Sans) as embedded font data —
  the same bytes the app itself already ships, so they existed twice in every
  file, and were most of a typical text deck's data. A deck now names those
  faces instead, and any deck that embedded them is slimmed on its next save.
  Other fonts you add are embedded exactly as before. A copy of the app older
  than this one shows those two families in the system fallback until it
  updates itself.
- **A shared deck applies only changes the relay has verified came from a
  writer.** The sync client no longer acts on a frame the relay did not vouch
  for; nothing changes for anyone editing normally.
- Groundwork with no visible change: the shared UI components every Bento app
  will draw from (menu, side panel, dialog, tooltip, toggle), and — from Johan
  Høgåsen-Hallesby (#423) — a build that runs its own release channel and
  relay can now configure both without patching the kernel.

## [1.0.19] — 2026-09-04

- **Bento Slides works on a phone.** Eight changes land together, because
  individually none of them was enough: a deck opened on a handset could be
  looked at and rearranged, but not written.

  **Text is editable by touch.** Opening a text box was bound to double-click,
  and a double-click never reaches the canvas from a touchscreen — so on a
  phone a deck was effectively read-only. Elements selected, moved and resized;
  no word in them could be changed. A tap on the box a previous tap selected
  now opens it, and on a table it opens the cell under your thumb. Mouse
  behaviour is untouched: one click still selects, two still open.

  **A formatting bar, which is also the only route to any of this on a phone.**
  Select words inside an open box and a bar appears over them — bold, italic,
  underline, strikethrough, code, title, heading, body, bulleted and numbered
  lists, and clear formatting. Bold and italic previously existed with no
  visible way to reach them (⌘B and markdown, neither mentioned anywhere in the
  interface); lists and headings could not be made at all. They are real list
  and heading tags in the document, sized proportionally, so a box keeps its
  hierarchy when you resize it and the canvas, thumbnails, presenter and print
  all agree.

  Lists and headings are the only part of this batch that changes what a file
  can contain, and they are additive like everything else in the format: a deck
  using them opens in any earlier copy of Bento, which keeps every word and
  simply shows the list without its bullets until that copy is updated. The new
  tags carry no attributes of their own, by construction.

  **Pinch to zoom, and two fingers to move the canvas.** A deck opens at
  19–27% on a handset, so it always needs zooming, and the only way to zoom was
  two small buttons in a corner. Pinch now drives the editor's own zoom,
  anchored between your fingers rather than snapping back to the middle of the
  slide, and the same gesture pans. The page itself still never zooms, and
  one-finger selection and dragging are unchanged.

  **Press and hold, or right-click, for a menu that belongs to the deck.**
  There was no context menu, so a right-click produced the browser's own — Back,
  Reload, View source — which is the wrong set of verbs for a slide and the
  first gesture most people try. Now an element offers Edit text, Cut, Copy,
  Duplicate, Bring to front, Send to back, Group and Delete; a thumbnail offers
  New, Duplicate and Delete slide; the canvas offers Paste. Press and hold is
  the same menu on a phone. The browser's own menu is deliberately left in place
  where it is the better one — form fields, links, and text you are editing,
  where the system carries spelling, dictation and look-up.

  **The toolbar can be reached at 320px.** Fully folded the bar still needs
  about 356px, and an iPhone SE — or any iPhone with Display Zoom on — is 320.
  The surplus was simply cut off, which put the ⋯ button 36px past the edge of
  the screen, taking Redo, Comment, Export PDF, Share, Language, Help and the
  whole save-as list with it, none of which had another route on a phone. The
  bar now scrolls, so a clipped button becomes a partly visible one.

  **The panels get out of the way.** Below 700px the side panels are drawers
  laid over the canvas rather than columns beside it. Tapping a thumbnail
  navigated correctly and then left the drawer covering the slide it had just
  moved to, so every slide change cost a second trip to the toggle. Picking a
  slide now closes the list, and tapping the slide beside any open overlay
  dismisses it. On a wide screen the panels are still columns and stay put.

- **Code on a slide — and it morphs.** A slide can hold a code snippet, syntax
  highlighted, and when the same snippet appears on two slides in a row the code
  *travels* between them. A line that moved moves; a call that changed position
  slides to where it went, and the lines it passes step out of its way. Nothing
  blanks and redraws.

  This is the deck's existing morph pointed at source code. Show a refactor as
  three slides and an audience watches the edit happen rather than comparing two
  static screenshots — the starter deck now walks through fifteen years of
  JavaScript, callbacks to promises to `async`/`await`, and the code rearranges
  itself at each step.

  Symbols with no counterpart on the previous slide fade in, staggered, once the
  movement is already under way, so a newly introduced line arrives as part of
  the same beat instead of snapping in. A word whose *role* changes while its
  text does not — `render(` becoming `.then(render)` — keeps its identity and
  travels, because turning a call into a reference is a refactor, not a rename.

  Highlighting is built in, covers 75 languages plus diffs and Markdown, and
  costs a deck about 10 KB. It is deliberately the cheaper of two tiers: the
  format keeps its seam for full grammars carried as per-deck assets, and
  nothing here closes that door.

- **A deck can set its own morph tempo.** The default 0.65 seconds is tuned for
  the ordinary case — a title sliding in, a shape growing, a journey of several
  hundred pixels. A code symbol moves about one line height, and at that tempo
  the whole journey is over in roughly 300 ms: measurably an animation, watchably
  a blink. A deck built around small, precise movement can now choose a slower
  beat, and decks that say nothing are unchanged.

  This one is a document setting (`present.morphSeconds`, clamped to 0.1–6
  seconds) with no control in the panel yet — reachable today by editing the
  deck's JSON through **Copy document JSON** / **Replace from JSON…**.

- **Deck-wide brand colours.** The Slide panel gains a **Theme** section — a
  background, a text colour and six accents — and every colour control now
  offers those swatches above its picker. Pick one and the deck *remembers where
  the colour came from*, so changing the theme later updates every element using
  it, across every slide. Pick a custom colour instead and it stays exactly as
  you set it: choosing by hand clears the link, because a colour you chose
  deliberately should never be overwritten by a later theme edit.

  The document keeps ordinary colour values throughout, exactly as before — the
  reference sits alongside them rather than replacing them. So a deck saved with
  a theme still opens correctly in any earlier copy of Bento, which simply sees
  a normal deck of normal colours.

- **The web demo says where your deck went.** bento.page always hands out a new
  deck — that is what it is for — so anyone who saved from it and came back
  later got a blank starter and reasonably read it as lost work. Their file was
  on disk the whole time; nothing on screen said so.

  Saving from the web now leaves a line naming the file it went to, and saying
  that this page always starts a new deck. Coming back after a save says the
  same thing before you start typing into a fresh one, with the name of the file
  to open — and **Start a new deck anyway** is always there, because some
  visitors do want a fresh one.

  Two things genuinely do not survive that trip and are worth knowing: version
  history and the recovery snapshot belong to the browser, not the file, so they
  stay behind on bento.page when the deck moves to your disk.

- **Every deck you save is smaller.** The runtime each file carries is now packed
  harder — about 26 KB off a Bento Slides file, for nothing given up. It is the
  same compression format as before, searched more thoroughly at build time, so
  files you already saved keep working and an older copy of Bento still updates
  itself against a new shell exactly as it did.

- **Saving into any of several granted folders.** With the browser extension
  installed, you can grant Bento more than one folder and a deck saves back to
  whichever one it came from. Two decks that share a filename in different
  folders both save correctly now; previously that ambiguity made Bento decline
  the save. Granting a large folder no longer costs anything either, so a whole
  home directory is as cheap as a single decks folder.

- **The toolbar is centred on a phone, and the Save button has its outline
  back.** At phone widths the deck title had 90px to sit in and now has 220px,
  because the folded bar centres and gives the title the room it frees. The Save
  button had lost its right-hand border and rounded corner below 700px, where
  the caret beside it is hidden — so it read as an unfinished edge rather than a
  button.

- **Fix: several buttons were unreadable in dark mode.** White text on a
  near-white button — the main action in a dialog, the toast that confirms a
  save, the active chip in a settings row, and the ＋ between slides. The
  colour of the text was fixed while the colour behind it followed the theme,
  so what read cleanly in light turned into white-on-white as soon as the
  interface went dark. The panel chevrons had a milder version of the same
  thing. Text now always takes the opposite colour to whatever it sits on.


- **Fix: audio and video played in a show even with Autoplay switched off.**
  Set a clip's *Autoplay* to Off and it still started the moment its slide came
  up — every time, in a saved file, on any browser. The only way to stop it was
  to remove the clip.

  The flag was written as an empty attribute rather than left off, and the
  slideshow engine treats an attribute that is *present* as a yes, whatever it
  says. Bento's own check read the value and was right; it simply never got
  asked. Present since audio and video arrived.

- **Fix: a fading slide painted over the morph behind it.** When a slide set to
  *fade* handed off to a morph, the outgoing slide dissolved on top of the
  animation — a 450 ms curtain over a 600 ms move — so the elements appeared to
  jump straight to their new arrangement. They had been travelling the whole
  time, underneath. Slides that hand off to a morph now cut instead.

- **Fix: a formula's new symbols appeared instantly instead of fading in.** A
  formula gaining a term showed that term snapping into place while every other
  symbol glided. Bento's animation engine recognised HTML and SVG elements but
  not MathML ones, so the fade was quietly written to the wrong place and never
  reached the screen. Formula symbols now arrive on the same staggered beat as
  everything else.

- **Fix: the palette swatches had a border you could not see on a dark panel.**
  The new theme swatches shipped with a border colour pinned to a light-mode
  value while the panel behind it followed the interface theme — the same
  mismatch the dark-mode fix above removes everywhere else. The border now
  follows the theme too.

- **Fix: the toast after saving an editor copy said only "Editor".** In seven of
  the eight built-in languages the message that confirms an editor copy was
  saved carried the translation of the neighbouring one-word "Editor" label
  instead of its own sentence, so a German user saving an editor copy saw a
  toast reading `Bearbeiter` and nothing else. All eight now say what actually
  happened. Downloadable language packs were never affected.

- **Fix: a diagram could restyle other diagrams on the same slide.** An SVG
  element can carry its own `<style>` block, and those rules were applied to the
  whole page rather than to the drawing they belong to. So a diagram that styled
  `.dot` or `.label` silently restyled every other SVG beside it — colours,
  strokes and dimming rules leaking between unrelated drawings, and the more
  diagrams a slide carried the stranger it looked.

  Nothing could escape further than that: a drawing's stylesheet has never been
  able to load or run anything, and still cannot. This was one diagram reaching
  another's appearance, not reaching out of the document.

  Bento already scoped the stylesheet you write in the element panel; the one
  that arrives inside pasted or imported SVG markup was never scoped at all.
  Both go through the same scoping now, and a drawing's own rules still apply to
  it in full.
- **Fix: a two-finger pinch on a phone could move an element and save the move.**
  Pinching to look closer at a slide would silently drag whatever was under
  your fingers and commit that move to the document — no visible cause, and no
  reason to reach for undo, so the deck was quietly wrong the next time you
  opened it. Measured on a real deck: a title at (88, 122) landed at (566, 469)
  after one pinch.

  The first finger had already begun an ordinary drag. Multi-touch over the
  canvas was then swallowed so the page would not zoom — but swallowing the
  events did not end the drag that was already running underneath, and it
  committed on release like any other. The pinch now takes the canvas and stops
  that drag, which is the same change that made pinch-to-zoom possible.

  Touch only, so phones and tablets, and it needed an element under your
  fingers — which on a slide is the ordinary case.

- **Filipino is now offered to people whose browser is set to Filipino.** The
  pack was filed under `tl`, the ISO 639-1 code for Tagalog, but browsers,
  Android, iOS and macOS all report Filipino as `fil` / `fil-PH` — so the pack
  could never be picked up automatically and only appeared if you went looking
  for it by hand. It is filed as `fil` now, with `tl` kept as an alias so a
  system that does report the old code still lands on it, and so a file already
  carrying the pack keeps working. Turkmen (`tk`) was checked at the same time
  and needed no change: `tk-TM` is what a Turkmen system reports.
- **Fix: a single click could leave an element stuck to the cursor, and the
  click that freed it moved the element.** Click once to select something and it
  would occasionally follow the pointer around the slide as though you were
  dragging it. The click that finally released it committed the move, so the
  element stayed where the pointer happened to be — a selection turning into an
  edit, with nothing on screen to say so and no reason to reach for undo.

  This one is not about phones. It is a race between how fast the click arrives
  and how fast the machine can respond to it, so it bites slower hardware of any
  kind: the person who reported it hit it roughly one click in five on an older
  desktop and never once on a current laptop. If your deck has quietly lost its
  layout and you have never pinched a phone screen, this is the more likely
  cause. Measured on the same machine before and after: 22 of 24 clicks stuck,
  then 0 of 24.

## [1.0.18] — 2026-08-15

- **Security: offline mode did not block everything it promised.** The switch
  says "nothing leaves this computer", and five things still went out with it
  on: a manual *Check for updates* called the release server, *Manage
  languages…* downloaded the pack index and any pack you added, a deck's video
  or image pointing at a web address still loaded from it, requests already
  running were left to finish, and a second tab that was already in a live
  session kept syncing edits.

  The last two matter most. A remote image or video in a document is the
  cheapest tracking beacon there is — it tells whoever hosts it that you opened
  the file, and when — and offline mode is exactly what you would turn on
  before opening a deck you did not write. The second tab was worse: real
  document content kept moving.

  Separately, where a browser blocks site data — a private window, or a
  locked-down setup — the checkbox showed the switch on while nothing had been
  stored, so it did nothing at all. It now holds for the session regardless and
  says plainly that it will not survive a reload.

  Offline mode now covers all of it: the network is reachable from exactly one
  place in the code, flipping the switch cuts requests and connections that are
  already open rather than only the next one, and a deck's remote images and
  video are left unloaded. Reported privately, with a reproduction — and found
  by watching real traffic after reading the code twice suggested there was
  nothing wrong.

- **Updating a file no longer interrupts you.** With Bento Tray installed and a
  folder granted, "Update this file" now finishes without a single dialog. The
  backup it leaves behind is saved **beside your document** instead of being
  downloaded — so the copy you would roll back to sits next to the thing it
  backs up, rather than in your downloads folder. Without the extension it is
  still a download, exactly as before.

  Two things caused the prompt. The backup was handed to the browser's download
  machinery, which asks where to put things if you have told Chrome to; and an
  update of a double-clicked file described itself to the extension as an
  export, so the extension — correctly — refused to write it for you.

- **Fix: Share opened cut in half on a narrow window.** Once the window is
  narrow enough to fold the toolbar into ⋯, opening **Share** from that menu
  drew the popover sliced down its left edge, with the properties panel showing
  through the gap where the rest of it should have been. Share and Language now
  open as a section of the ⋯ list itself — full width, scrolling with it,
  nothing hanging over an edge to be cut off.

  The ⋯ menu scrolls when it has more in it than fits on screen, and a box that
  scrolls in one direction quietly clips the other whether you asked for that or
  not. Anything floating inside it was always going to be trimmed. Wide windows
  were never affected: the fold only happens when the toolbar runs out of room.

- **The update card drops its peach stripe.** The "Version X is available" card
  in About carried a thick accent rule down its leading edge — the only stripe
  of its kind anywhere in the app, and a hard-coded colour, so it stayed peach
  while everything around it moved into dark mode. It now has the same quiet
  1px border as every other surface in the dialog and themes along with them.
  The accent stays where it earns its place: on the button you press.

## [1.0.17] — 2026-08-10

- **Security: update this file. A deck could run code hidden in its own
  content.** Ordinary-looking document content — an image, a shape, an embedded
  drawing — could carry script that ran when the slide was drawn, or quietly
  send the reader somewhere else. No unusual file was needed and nothing looked
  wrong on screen.

  That matters more here than in most applications, because a Bento file is not
  a passive document: the page holding it also holds the live-session keys, the
  local autosave copy, and — where the browser allows it — permission to write
  back to the file on disk. Anything running inside the page inherits all of it.

  Every path that turns author content into a page is now sanitised: the
  renderer, the still image written for file-manager thumbnails, and the PDF
  export. The iOS host no longer trusts a filename a document supplies, blob
  fetches verify what they received, and new password-protected files use a
  stronger key derivation.

  **Two exports were also leaking.** "Copy document JSON" carried the live
  room's private keys — while suggesting you paste the result into an AI chat —
  and "Save as template…" wrote readable content out of a password-protected
  deck. A third case kept a key in an invite copy that should not have had one.
  All three now strip, through one list in one place rather than three
  independent decisions.

  **If you have already shared a live deck** — its JSON, or the file itself, to
  a chat, a ticket or an agent — updating does not retract that. Use *Share →
  Rotate keys*, which mints a new room and revokes the old one, then re-share
  the new copy. If you published a template made from a password-protected
  deck, treat its contents as disclosed: rotation cannot take back what the
  template already wrote in the clear.

  Found by auditing this repository rather than by a report, with an
  independent adversarial review on each round, and every fix was checked to
  fail against the previous build before being kept. The collaboration relay is
  deliberately **not** part of this release — a relay deployment cannot be
  undone by a file update, so it ships separately once its own regression is
  resolved.

- **A dark interface, if you want one.** *About → Appearance* offers Match my
  system, Light or Dark. It follows your machine by default and changes as your
  machine does, so a laptop that dims at sunset takes the editor with it.

  **Your deck does not invert.** Dark dims the chrome around the slide; the
  slide itself stays exactly as authored, because its background is your data
  and someone proofing at midnight still needs to see what will be projected.
  The presenter window stays dark in both themes — you present in a dark room.

  The theme is a viewer preference, stored on your machine and never written
  into the file, so it never travels to whoever you send a deck to. Same rule
  the interface language and reduced motion already follow.

- **Hide a slide from the show.** Toggle *Hide slide* in the Slide panel and it
  stays in the deck, fully editable, but drops out of the walk: arrow keys pass
  over it, PDF export leaves it out, and it is never picked as the file's
  thumbnail. An element `link` still reaches it, which is the point — backup
  numbers, an appendix, the detail slide you only open if somebody asks.

  Hidden slides do not take a page number, so `{{page}}`/`{{pages}}` stay
  contiguous for the audience: the same rule interactive states already follow,
  rather than a second one to remember. If you prefer the office-suite
  behaviour, where a hidden slide keeps its number so the visible ones do not
  renumber while you toggle slides during rehearsal, turn on *Number hidden
  slides* under Slideshow.

  The sidebar shows what the audience would count — a hidden slide's number is
  struck through, or replaced by a dash when it has none — because a slide you
  have forgotten you hid is a slide you find out about mid-presentation.

- **A deck that is being shared now says so before an agent reads it.** A file
  with live collaboration switched on carries the keys to its own session —
  that is what makes sharing work without accounts, and it means anything
  receiving the file receives the room: a chat, a ticket, an agent harness.
  Nothing about a document looks like a credential, so this was easy to do by
  accident.

  The agent guide and the packaged skill now open by checking for it and
  saying so, and `window.bento.validate()` reports it as
  `collab-secrets-present` — only when private key material is actually there,
  so a read-only copy stays quiet. Removing the keys afterwards does not
  retract them; if a shared deck has already gone somewhere, *Share → Rotate
  keys* is the remedy.

- **Fix: a live session could crash when two people created the same element at
  the same moment.** Sharing an element id across slides is the morph idiom —
  it is what id continuity is *for* — so two collaborators inserting one
  concurrently is ordinary, not a collision. If one copy carried a property the
  other did not (a shadow, a gradient fill, an outline, a group, a link), the
  replica receiving the other's insert threw and the session stopped. Nothing
  was lost from the file; the tab simply stopped keeping up. Same one-line
  defect as the two before it in this engine — a debug string built eagerly
  around a value that can legitimately be absent — and it is now pinned by a
  test with a deterministic trigger rather than left to a random rig's depth.

- **Fix: the end of the toolbar could be cut off the right edge.** Between
  roughly 1200 and 1250 pixels wide, the buttons on the right ran past the
  window while their labels were still showing — the bar collapsed to icons at
  1200px, but it actually needed 1250px to fit. A fixed width was never going
  to be right, because the same buttons need a different amount of room
  depending on browser zoom, system text size, the language the interface is
  in, and whether the update chip is showing. The bar now measures itself and
  steps down through its tiers until it fits, whatever is in it.

- **Fix: on a narrow window, the ⋯ menu could not be clicked.** With the
  properties panel open, the menu opened and drew in full, but every click on
  it landed on the panel behind instead. The toolbar sits in its own painting
  layer, and that layer was ranked below the panel — so nothing the menu itself
  could do would bring it forward. The toolbar now sits above the panels, where
  a menu that escapes it belongs.

- **Fix: choosing a custom slide size now reveals its width and height.** The
  page-size picker rebuilt the properties panel before recording any custom
  state, so a preset-sized deck immediately snapped back to its preset and the
  two inputs never appeared. Custom mode now reveals the existing controls
  without changing the document until a dimension is actually edited.

- **Fix: the toolbar keeps its height as you resize the window.** Narrowing
  past 760px used to shave 4px off it and then, below 700px, add 14px back for
  touch-sized buttons — so the bar shrank and then grew while a window was
  being dragged. It now narrows horizontally only, which is where the room was
  needed anyway, and has two heights with a reason each: normal, and taller on
  a phone where every button is a 44px target.

## [1.0.16] — 2026-08-03

- **Fix: the slide could open off-centre, pushed to one side and clipped.**
  Most likely on a deck whose page is larger than the default — a 1600×900 deck
  outgrows the editing canvas at zoom levels where a 1280×720 one still fits.
  The canvas gained room to pan past the slide's edges in 1.0.14, and turning
  that room on moved the slide within the scrollable area without moving the
  view with it, so you were left looking at the empty margin beside your slide.
  Clicking the zoom percentage snapped it back, because that was the one action
  that re-centred. The view now stays put across any re-layout.

## [1.0.15] — 2026-08-03

- **Fix: removing a formatting option no longer disconnects the people you are
  working with.** While a live session was running, taking something *away* —
  switching a gradient fill back to solid, turning an outline off, ungrouping,
  unlinking a chart from its table, clearing a click target — crashed everyone
  else's copy of the deck. The person doing it saw nothing wrong; their
  collaborators' sessions stopped applying changes.

  Removing a property is sent as an instruction with no value attached, and one
  line of diagnostic code assumed a value was always there. Adding things was
  always safe, which is why this survived: the convergence tests only ever
  added, so an op that takes a property away had never once occurred in 45,000
  checks. They generate removals now.

- **"Save a copy…" and share exports remember their own folder.** The save
  picker used one identity for every kind of save, so it opened wherever you
  last put a view-only copy even when you were saving your working file.
  In-place saves, copies and share exports now each remember their own last
  location.

  Underneath, this makes the *intent* of a save visible to anything hosting
  Bento — `tray/ios`, and browser hosts — which previously could not tell ⌘S
  from "Save a copy…" at all, because both arrived with identical arguments.

- **Fix: the topbar came back in the wrong order after the window narrowed and
  widened again.** Below 700px the bar folds its buttons into two menus, and
  unfolding put them back by a rule rather than by memory — everything except
  Redo went into the right-hand group, immediately before Format. So Comment
  migrated out of the insert tools it belongs to, and Save ended up sitting
  after Help. Each button now returns to the group it was authored into, in the
  order the bar was built with.

- **Fix: a deck opens where the browser refuses it storage.** With site data
  blocked, inside some embedded webviews, or in any sandboxed frame, a Bento
  file showed *"This file could not start"* and nothing else — because reading
  the `localStorage` property (not calling a method on it, merely reading it)
  throws in those contexts, and the very first thing the app did was read your
  saved language. One unreadable preference cost you the whole document.

  Preferences now fall back to their defaults instead: the deck opens and
  behaves as it would for a first-time visitor. Anything you change during the
  session works normally; it just is not remembered.

## [1.0.14] — 2026-08-02

- **Pan the canvas by dragging, and past the slide's edges.** The scrollbars
  were the only way to move a zoomed slide, which puts the control at the edge
  of the screen while the work is in the middle of it. **Hold space and drag**
  to pan — the gesture nearly every canvas tool uses — or drag with the middle
  mouse button if yours has one. On a trackpad a two-finger scroll already
  panned once you were zoomed in, and still does.

  Scrolling also used to stop dead at the slide's edges, so at high zoom a
  corner element could never be moved off the corner of the screen to work on
  it. There is now half a screen of room beyond every edge once you zoom past
  fit — enough for any point on the slide to reach the middle — and none at all
  while the whole slide fits, so a view that needs no scrollbars still has
  none. Asked for by gcgbarbosa.

- **Fit a text box to its text, in one click.** A box that is too short lets its
  content spill over whatever sits below it, and one that is too tall throws off
  its alignment against everything beside it — neither is visible in the numbers.
  The Typography panel now has a button that sets the box to exactly the height
  its text needs, and tells you what that is before you press it.

  Underneath is `window.bento.measure()`, which answers the question the format
  could not: how tall is this string at this width, in this font? Ask it with a
  spec and you can size a box *before* creating the element, which is what turns
  generating a deck from guess-then-correct into laying it out right the first
  time. Requested by thinkbig1979.

- **Entrances and count-ups now run on morph slides.** Both were skipped
  wholesale on any slide reached by `transition:"morph"`, which the authoring
  guide actively encourages — so a headline statistic rendered as a static
  number, and an element told to sweep in from the right got a small upward
  nudge instead.

  The rule is now per element. One that morphs in from the previous slide is
  already in motion and still ignores both. One that is **new** to the slide has
  nothing to fight, so it counts up, and enters the way you asked — direction,
  duration and order included. Elements with no `fx.enter` keep the automatic
  fade-and-rise, so nothing changes in a deck that did not ask for it.

- **Fix: the built-in layouts fit the slide.** They were drawn for a 1600×900
  stage while the default deck is 1280×720, so applying *Title* put the title
  box 160 px off the right edge and *Title + content* overflowed the bottom by
  88 px. They are now scaled to the deck's own page size, which also makes them
  correct for the custom sizes the slide panel offers.

- **Check a deck for what the runtime silently swallows.** Almost everything
  that goes wrong in a generated deck fails quietly: a typo'd property is
  ignored, a `dash-march` loop on a solid stroke animates nothing, a typeface
  the file never carried falls back to something else, and text overflows its
  box while the JSON looks perfect. `window.bento.validate()` reports all of it
  in one structured pass, including text overflow measured against the real
  renderer. It only reads — it never changes the document.

  Its first run found dead configuration in our own starter deck: three charts
  carrying a chart option the renderer has never read, and two entrance
  animations that could never play. Requested by thinkbig1979.

- **Fix: two gallery templates asked for a typeface they did not carry.** The
  Orbital and Pixel Picnic templates set their text in Instrument Sans but
  embedded no font at all, so every viewer without that typeface installed
  silently got Helvetica Neue instead. They now carry the face — and only the
  face they use, rather than every font the gallery has. The failure was
  invisible to us for the worst possible reason: whoever builds a template is
  the person most likely to have its typeface installed.

- **The agent authoring guide describes what the runtime actually does.**
  `agents.md` gained the download URL, the real `fx.loop` parameters (and the
  `strokeStyle` a dash-march needs to be visible), the chart option keys
  charts-lite honours, `morphId`, layouts and `role`, column arithmetic for the
  1280×720 canvas, and an accurate account of embedded fonts. Every gap here
  was found by an agent authoring a deck from the guide alone, and every one of
  them failed silently. Reported in detail by thinkbig1979.

## [1.0.13] — 2026-08-02

- **Fix: fade, slide and zoom transitions animate again.** They had been
  instant cuts. Reveal only mounts slides within `viewDistance`, which was set
  to 1 — so the slide being moved *to* was not in the page, and a CSS
  transition had nothing to animate into. Morph was unaffected, because that
  is Bento's own animation rather than Reveal's. Found and fixed by James
  London.

- **Copy and paste keeps embedded typefaces intact.** Pasting elements into
  another deck used to lose their embedded font entirely, and pasting slides
  carried every face in the source deck while omitting the bytes they pointed
  at. Both now carry exactly the faces in use, and a name collision keeps the
  recipient's own bytes. Fixed by Kushida.

- **Update notes now cover every version you skipped.** The About dialog
  described only the newest release, so upgrading across two versions told you
  nothing about the one in between — and 1.0.12 was barely a day old when this
  release became necessary. It now spans the releases you missed.

## [1.0.12] — 2026-08-01

- **A laser pointer while you present.** Press **L** in the slideshow and the
  cursor becomes a red dot trailing a short comet tail, for pointing at the
  thing you are talking about. Press L again to put it away. It is presenter
  equipment, not deck content: nothing about it is written into the file, so a
  deck you point at is byte-identical to one you did not.

- **Decks thumbnail properly on iPhone and iPad.** 1.0.11 taught files to draw
  a picture of page one in Finder, and it worked everywhere except the platform
  most likely to need it — iOS renders neither a page's JavaScript nor its
  `<noscript>`, so a deck in Files stayed the same dark box. The preview is now
  ordinary markup followed by a script that removes it before the browser paints
  a frame, which the thumbnailer keeps and every reader never sees. Existing
  decks pick this up the next time you save.

- **Count-up numbers keep their thousands separators.** A number written
  `1,234` counted up to `1.234` and stayed wrong once the animation finished;
  `1,234,567` became `1.2340000`. Numbers now settle exactly as you typed them,
  in your own convention — `1,234.5` and `1.234,5` both survive, and a sentence
  ending in a number keeps its full stop.

- **The tab tells you which file you are editing.** A deck's title and its file
  name drift apart constantly — rename the deck and the file on disk keeps its
  old name — and only one of them answers *what does ⌘S overwrite?* The tab and
  a small chip beside the title now show the file, whenever the two differ.

- **Save offers the file you are looking at.** Opening `Q3-board.bento.html`
  and pressing ⌘S used to propose saving `Bento_Slides_Showcase.bento.html` —
  the name was built from the deck's title, so an ordinary save quietly
  suggested a *second* file beside the real one. It now offers the file you
  actually opened. (Exports — share copies, templates — still name themselves;
  those are deliberately new files.)

- **Drop a deck onto an open editor to switch to it.** With a deck already open,
  dragging another `.bento.html` in from Finder opens it in place of the current
  one. On Chrome and Edge it arrives with permission to write back, so ⌘S saves
  it without a dialog — which a deck opened by double-clicking cannot do, since
  the browser gives such a page no way to write to its own file.

- **Release notes in the About dialog get room to be read.** An available
  update is now one card — version, what changed, and the two ways to take it —
  and the notes are a real list inside their own scroll region rather than a
  140px porthole in a dialog that was itself scrolling. The dialog is 440px
  wide instead of 360 (capped to the viewport, so a 375px phone keeps its
  gutters), which is enough that the five bullets a release carries fit whole
  at any normal window height.

- **Turkmen, taking the language packs to 22.** Contributed and reviewed by a
  native speaker (Mekan Soltanov), and the only pack currently complete against
  the whole interface. Install it from the globe menu → Manage languages.

- **Save a copy, set a password or reach version history from a phone.** The
  Save button's caret does not fit beside a 44px target, which left every file
  operation behind it unreachable on a phone — save a copy, duplicate as a new
  deck, the password actions, version history and the JSON round-trip. They now
  sit at the bottom of the ⋯ menu.

- **Fix: the current slide's thumbnail stays visible.** Walking a long deck with
  the arrow keys scrolled the canvas but not the sidebar, so the highlighted
  thumbnail wandered off-screen. Contributed by Yishen Tu.

- **Fix: the auto-save tip pointed at the wrong menu.** It said version history
  lived in About; it moved to the Save menu several releases ago.

## [1.0.11] — 2026-07-27

- **LaTeX maths in any text box, rendered as MathML.** Type `$E=mc^2$` and it
  renders as a formula — `$$…$$` for a display equation on its own line. The
  document stores exactly what you typed, so a deck with maths still opens in
  an older copy of Bento: you'll see the plain `$E=mc^2$` rather than a broken
  slide.

- **Symbol-level formula morphing.** On a morph transition, a term that
  crosses the equals sign is *seen to travel there* instead of the whole
  formula crossfading. Give the element the same id on both slides and `$a + b
  = c$` becomes `$a = c - b$` with the `b` moving across. The starter deck
  demonstrates it.

- **Twenty-one installable language packs, each hash-signed.** The globe menu
  gains **Manage languages…** — install a language from the release channel or
  remove one you don't need. Arabic, Hebrew, Hindi, Korean, Russian,
  Ukrainian, Vietnamese and fourteen others are available without adding a
  byte to files that don't use them. Each pack's fingerprint is signed
  alongside the release, so installing a language is verified exactly like an
  update.

  Your choice lives in the browser, never in the document — a deck written in
  Tokyo opens in French chrome for a French reader, and the deck itself is
  unchanged either way.

- **The editor is usable at 402px — the topbar folds instead of overflowing.**
  The toolbar used to need about 680px of a 402px screen: it ran off the edge,
  took the Save button with it, and because nothing clipped it, swiping the
  toolbar dragged the whole canvas sideways. On a phone it now folds into two
  menus — ＋ for inserting and ⋯ for everything occasional — leaving slides,
  insert, undo, format, save and more, at proper touch size. The side panels
  slide over the canvas instead of squeezing it, so the slide you're editing
  is no longer the smallest thing on screen. Nothing changes on a laptop.

  The save-as list — save a copy, duplicate as a new deck, the password
  actions, version history and the JSON round-trip — sits at the bottom of ⋯ on
  a phone, because the caret that opens it on a laptop doesn't fit beside a
  touch-sized Save button.

- **Decks carry a page-one preview, so Finder and Files thumbnail them
  properly.** Every Bento file used to thumbnail as the same dark box, because
  thumbnails are drawn without running a page's JavaScript and, until Bento
  boots, every deck genuinely is the same bytes plus the same boot splash.
  Saving now writes a still picture of page one into the file, which is what
  those previews draw instead — so a folder of decks is finally something you
  can read. It costs about 14 KB on a typical deck (under 2% of the file),
  never more than 64 KB: a page with a big photograph keeps its layout and its
  words and drops the photograph rather than carrying it twice. Nothing
  changes when you open a deck normally — the picture is written for software
  that can't run the file, and is never shown to a reader.

- **Added an optional virtual laser pointer for presentations.** Press `L`, or
  use the new `🟒` laser button in speaker view, to point at the audience slide.
  The pointer stays local to the current show and leaves a short, smooth,
  tapered trail as it moves.
- **Chart labels and legends now honor their visual options.** The lightweight
  chart renderer applies configured font sizes and weights to axis labels and
  legends, respects legend spacing and placement, and measures CJK legend text
  correctly so localized series names no longer overlap.

  **A password-protected deck gets no preview at all.** A readable picture of
  the title page sitting next to the encrypted document would give away exactly
  what the password is there to protect, so encrypted decks keep the plain dark
  thumbnail — and a deck that had a preview loses it the moment you set a
  password.

- **Deck-level toggles for slide number, progress bar and corner arrows.**
  They live in a new **Slideshow** section of the slide panel. They're
  deck-wide and travel in the file, so a deck you hand to someone else
  presents the way you designed it.

- **Release notes ride in the signed manifest, shown before and after
  updating.** When an update is available the About dialog now lists the
  headlines from that release inline, instead of only a version number and a
  link off to GitHub — and because they travel in the signed manifest, they
  can't be tampered with. After the update lands and you reload, Bento says
  once which version you're now on, with a link to the full notes. It only
  says it if you actually upgraded: someone opening a deck you sent them never
  sees it.

- **A Screen Wake Lock is held for the length of a presentation.** Phones and
  laptops used to dim and lock partway through a talk if you left a slide up
  for a couple of minutes. Bento now holds the screen on for the length of the
  show and lets go when you exit — and takes the lock again if you switch away
  and come back.

- **Honest save messaging where the File System Access API is missing.** Those
  browsers (and every browser on iPhone and iPad) can't rewrite a file in
  place — Bento hands back an updated copy instead. The editor used to say the
  opposite in its tooltips and only admit it in a passing message *after* the
  first save. It now says what will actually happen before any work is at
  stake, once per browser, and the Save button describes the real behaviour.

  Those browsers also now show that your work *is* being kept safe. Bento has
  always snapshotted the deck into the browser as you edit and offered it back
  when you reopen, but on Safari and Firefox nothing ever said so — the only
  signal was an amber dot that never cleared. It now reports when it last
  backed up, while still showing the file itself as out of date, because it is.
  (A password-protected deck is never snapshotted, so it stays quiet rather
  than promise a safety net it doesn't have.)

- **The update save dialog pre-fills the open file's own name.** It offers the
  name of the deck you have open rather than one derived from its title — so a
  file called `Q3-board.bento.html` no longer offers to save itself as
  `Q3_Board_Review.bento.html`. The backup written alongside an in-place
  update follows the same name. Where the save dialog opens is set by the
  browser and can't be pointed at a folder by the page, but it now remembers
  the last place you saved, so the second update onwards starts in the right
  directory.

- **The starter deck is called “Bento Slides Showcase” again.** The lowercase
  rebrand swept the deck's own title along with the app's, but a deck title is
  a document name — it shows in the window title and becomes the suggested
  filename — so it reads better in title case. The `bento/slides` wordmark is
  unchanged.

- **Charts honour axis and legend text styles, and measure CJK correctly.**
  The lightweight chart renderer applies configured font sizes and weights to
  axis labels and legends, respects legend spacing and placement, and measures
  CJK legend text correctly so localized series names no longer overlap.

- **Fix: a formula you opened but didn't change now redraws when you finish.**
  Editing a formula (or a `{{page}}`-style field) shows its raw source; leaving
  without typing anything used to leave that source on the slide until
  something else happened to repaint.

- **Fix: Reveal's scroll view no longer activates below 435px.** Below about
  435px wide, the presentation was quietly switching to a scrolling reading
  layout instead of a slideshow — so swipe navigation stopped working and
  hidden interactive slides became scrollable content.

- **Fix: saves no longer accumulate an uncompressed copy of the stylesheet.**
  Each save wrote a fresh, uncompressed copy of the app's stylesheet into the
  file, which the next save then copied again — a deck saved ten times carried
  ten of them and had put on a megabyte for nothing. The stylesheet belongs in
  the compressed runtime payload, where it takes 27 KB and is written exactly
  once; a file that already accumulated copies drops all of them the next time
  you save it.

- **Fix: the cartesian grid reserves room for the legend's real height.**
  Charts that don't set their own margins now leave room for the legend at
  whatever size it's set to, instead of assuming the default one.

- **Fix: starter-deck axis labels back above the WCAG AA contrast floor.**
  They were being drawn half-transparent against a dark panel.

- **Fix: the About dialog's update section no longer overlaps the controls
  below.** Once an update was found, the extra heading and buttons collapsed
  into a sliver and drew on top of the auto-check and offline switches. It now
  takes the room it needs and the dialog scrolls.

## [1.0.10] — 2026-07-25

- **Table defaults can follow the deck theme.** A deck may now define table
  colours, typography, spacing, borders, and corner radius in `theme.table`.
  Tables inserted from the toolbar inherit those defaults, and switching back
  from the Minimal preset restores the themed header treatment. Existing decks
  without table defaults keep the same built-in appearance.

- **Fix: deleting a slide could empty the deck entirely.** The "a deck needs at
  least one slide" guard counted the slides you had rather than the ones that
  would be left — and deleting a slide also deletes its interactive states. So
  a deck holding one slide plus one state of it passed the check, lost both,
  and left the editor with nothing to show. Deletion then appeared stuck. The
  guard now checks what survives.

- **Fix: setting a morph id by hand did nothing.** Pairing two elements across
  slides via the Morph panel silently failed — the element matched up but never
  animated, so morphing only worked through the duplicate-a-slide route. Both
  ways work now.

- **Photos and video now work in live collaboration.** This finishes what
  1.0.9 could only warn you about: previously anything past about half a
  megabyte was simply too big to send to your collaborators. Now a large image
  is uploaded once, encrypted, and everyone else pulls it down in the
  background — so you can drop a full-resolution photo into a shared deck the
  same way you would in a deck you're editing alone. A 3MB photo used to
  produce a message the relay refused outright; it now travels as a reference
  of about a hundred bytes.

  As always the server never sees the picture: it is encrypted before it
  leaves your machine, and the relay stores bytes it cannot read. Collaborators
  on the same computer don't involve the relay at all. Small images are still
  carried inside the document exactly as before, so nothing changes for
  ordinary decks, and a self-hosted relay without blob storage keeps working —
  it just falls back to the old inline-only behaviour.

## [1.0.9] — 2026-07-25

- **Fix: large text could silently kill live collaboration.** A text box of
  roughly 200KB or more crashed the change-differ — and because that runs on
  every edit, *nothing* synced afterwards, on any slide, with no error shown.
  Collaboration simply stopped. Fixed, and a failed diff can no longer wedge a
  session either: it now recovers by sending a full snapshot, so a future bug
  of that shape degrades instead of silently breaking.

- **Fix: adding a large image while collaborating failed silently.** An image
  over about half a megabyte was dropped on its way to your collaborators —
  they saw a broken picture, and your editor kept retrying it forever. Bento
  now tells you when something is too large to share live (and says so once,
  instead of looping). The size limit itself roughly doubled. Larger media
  still can't be added mid-session; that needs a deeper change, and it's next.

- **The wordmark is lowercase.** `bento/slides`, matching what the file has
  always called itself internally, and the website now uses the `bento/.`
  platform mark.

- Under the hood: shared machinery (saving, encryption, auto-save, updates,
  animation, charts, translations) moved into a common kernel so the coming
  apps use exactly the same document lifecycle as slides. No behaviour change
  — the built file is byte-identical apart from the rebrand.

## [1.0.8] — 2026-07-24

- **Reduce motion during a presentation.** A calmer show for motion sensitivity,
  a laggy projector, or a weak machine. It honours the OS *prefers-reduced-motion*
  setting automatically; the presenter can also toggle it with **M** (or the ⏸
  button in speaker view). When on, slide transitions cut instantly and every
  animation — morph, entrance staggers, count-ups, dash-march / motion-path loops,
  ken-burns — is skipped, so elements just show their final state. It's a
  viewer/presenter preference (persisted per browser), never written into the
  document.

- **Gradient text.** Text can take a multi-stop linear gradient fill (angle +
  colour stops), painted into the glyphs — edited in the Typography panel.

- **Outlined & hollow text.** A text outline (width + colour) with an optional
  hollow interior — the classic outlined section-break word.

- **Element blur & blend modes.** Any element can take a Gaussian blur and a CSS
  blend mode (screen for neon light glows, multiply/overlay for editorial
  duotones), in the Effects panel.

- **Frosted-glass panels.** Elements can blur what's behind them
  (backdrop-filter). Screen-only — pair with a translucent fill so PDF/print
  show a graceful flat panel.

- **First-run Slideshow hint.** New editors get a peach neon-runner cue tracing
  the Slideshow button until they present once (and again on hover); the About
  dialog now links back to bento.page.
- **Fix: live edits no longer lose focus when a collaborator changes something.**
  A remote collab op used to trigger a full canvas repaint that tore down the
  text (or table-cell) node you were typing in — stealing focus and resetting
  the caret. The canvas now defers the repaint while an inline edit is in
  progress (a burst of remote ops coalesces into one repaint), and catches up
  the instant the edit commits. Your edit is untouched; everyone else's changes
  still land — you just see them when you finish typing. (The most-reported
  rough edge from the Show HN launch.)

- **Fix: charts with negative values now baseline at zero.** A bar/line chart
  whose data crosses zero drew everything from the bottom of the plot — negative
  bars pointed up and the x-axis was pinned to the floor. Bars now grow from the
  zero line (positive up, negative down), and the x-axis line sits at zero so
  values dip below it. All-positive charts are unchanged.

- **Fix: two-finger pinch no longer breaks selection on mobile Safari.** A pinch
  over the canvas started a rubber-band marquee and, combined with the page
  zoom, threw the selection box off and could crash the page. Multi-touch
  gestures are now ignored by the marquee and the page pinch-zoom is suppressed
  over the canvas; single-touch scroll and selection are unaffected.

## [1.0.7] — 2026-07-22

- **In-place update keeps its handle.** When a deck opened *without* a File
  System Access handle (e.g. double-clicked from disk) is updated via "Update
  this file…", Bento now keeps the handle the save-picker grants — so this and
  every later update rewrite the file in place silently, instead of re-prompting
  each time. (A double-clicked file gives the browser no handle on open, so the
  first update still needs you to overwrite the file you have open in the save
  dialog; after that it's automatic.)

- **Editable morph id.** Elements now carry an optional `morphId` that
  overrides which element they morph into across slides, so two
  independently-created elements can be paired without the duplicate-a-slide
  dance. The element panel gains a **Morph** section: a "Morph id" field (set it
  back to the element's own id to clear the override) and a "Pair with" picker
  that adopts another slide element's key. `id` stays the stable identity —
  selection, connectors, comments and live-collab node identity are untouched —
  and the default morph (elements sharing an `id`) is unchanged, so existing
  decks behave identically. Same-slide key collisions are rejected inline.

- **True bezier curve editing.** Selecting a curve now shows real pen-tool
  control handles (in/out tangents) on each anchor — drag a handle to bend the
  curve exactly. Smooth anchors mirror the opposite handle; Alt breaks a corner.
  Double-click a segment to insert an anchor (a de Casteljau split that
  preserves the shape), double-click an anchor to remove it. Replaces the old
  Catmull-Rom anchor editing, which sampled the rendered curve into approximate
  points and re-smoothed on every drag — lossy, drifting, no real handles. The
  new model parses the path's actual control points and round-trips losslessly.

- **Hybrid bezier motion paths.** The "Edit path on canvas" motion-path editor
  (the trajectory a presenting element loops along) now uses the same exact
  cubic-bezier core. It stays SIMPLE by default — drop and drag waypoints and
  the path auto-smooths, exactly as before — but selecting a waypoint reveals
  its in/out control handles, and dragging one flips that point to "manual" for
  a precise arc or a sharp corner (Alt) while untouched points keep
  auto-smoothing. Inserting a point (double-click the path) splits the curve
  without changing its shape. Because the path is now stored as explicit cubics,
  the old sample-and-re-smooth round-trip drift is gone: a motion path is
  byte-stable across open/save, and existing decks reopen unchanged. Per-anchor
  speed (scroll a point) and the live preview dot are preserved. Double-clicking
  a waypoint to remove it is detected directly on the point's mousedown (the
  select-on-click redraw would otherwise defeat the browser's dblclick, which
  needs both clicks on the same element) — so remove now works whether or not the
  point was already selected.

- **Help: the `?` overlay now documents lines, curves & motion paths.** New
  "Lines & curves" and "Motion paths" sections spell out the gestures — draw from
  the Shape menu, drag points, click a point for bézier handles, Alt for a sharp
  corner, double-click to add/remove a point, scroll a motion-path point to set
  its speed.

## [1.0.6] — 2026-07-21

- **Fix: topbar menus were icon-only on narrow screens.** The responsive rule
  that collapses topbar button labels to icons below 1200px also hid the label
  of every item INSIDE the dropdown menus (Save, language, shapes, media) —
  on phones they rendered as icon-only mystery lists. Menu items are exempt
  now; only the bar-level buttons collapse.

## [1.0.5] — 2026-07-21

- **Fix: dropdowns unreadable on dark-mode phones.** The app never declared a
  color scheme, so dark-mode Android/iOS rendered NATIVE form controls dark
  (and Chrome-on-Android could force-darken the page) while the ink stayed
  dark — dark-on-dark "blank" dropdowns. The shell now declares
  `color-scheme: only light` (meta + CSS) and form fields carry explicit
  light background/ink. The 1.0.4 iOS `user-select` fix remains as the
  second half of the story.

## [1.0.4] — 2026-07-21

- **Fix: dropdowns rendered blank on iOS Safari.** WebKit draws a `<select>`'s
  chosen value as empty text when any ancestor sets `user-select: none` — which
  `.ed-root` does for the whole drag-driven UI. Form fields (`select`, `input`,
  `textarea`, contenteditable) now restore `user-select: auto` explicitly.

- **Skill renamed `bento-deck` → `bento-slides`** and moved into a Claude Code
  plugin marketplace at the repo root (`/plugin marketplace add nyblnet/bento`,
  then `/plugin install bento-slides@bento`). Also published as a claude.ai
  uploadable zip (`bento.page/skills/bento-slides.zip`); the old
  `skills/bento-deck/SKILL.md` URL keeps serving the current skill. The skill
  now bootstraps from nothing: it downloads the latest signed release itself,
  so "make me a deck" works in an empty folder.

## [1.0.3] — 2026-07-21

- **Fine-grained collaboration (per-person keys).** New decks mint an OWNER
  key; "Invite to edit…" saves a copy carrying an owner-signed invite, and
  every opening device joins with its own key. The People panel shows
  key-verified names, roles and fingerprints (including your own identity),
  and the owner can REMOVE one person — cryptographic revocation enforced by
  the relay, nobody else disturbed. Legacy decks keep working; "Reset access"
  upgrades them.
- **The public guestbook is owner-moderated now** (same scheme, public invite);
  daily auto-roll is off — moderation replaces blanking.
- **Menus rebuilt around one rule — Save is for you, Share is for others.**
  A split [Save|▾] button (with the unsaved-changes dot on its corner) holds
  copy/duplicate/password plus Version history and the JSON round-trip; the
  Share panel holds invite/view-only/present-only/template with People and
  session controls. Icons and tooltips everywhere; a language globe in the
  topbar replaces the About picker.
- **Slideshow controls**: one split pill beside the zoom control — Slideshow
  (fullscreen), Present in this tab, Open speaker view.
- **Share exports name themselves** (-invite / -viewonly / -presentonly /
  -template) and no longer hijack the ⌘S target — previously a later save
  could overwrite an exported copy with the full document.
- **Canvas stability**: element drags can no longer make the slide jump
  (scrollbar appearance reflow fixed); connector anchor points are visible and
  snap; freeform and polygon drawing tools join line/curve/connector.
- All new UI strings translated across the 7 locale catalogs.

## [1.0.2] — 2026-07-20

- **Live-collab stability**: WebSocket keepalive (client ping + relay auto-pong,
  hibernation-safe) so idle connections stop getting reaped — fixes the
  frequent connect/drop churn. Client also detects a dead socket fast and
  reconnects instead of hanging. (Relay redeployed.)
- **Presenter view** overhaul: the speaker window is now a full presenter
  surface — nav bar (first/prev/next/last + counter), clickable thumbnail rail,
  all-slides grid, black-screen toggle, and keyboard control from the window
  itself. It opens from a launcher button by the present controls (or the Slide
  panel) and persists so present mode adopts it.
- **Window Management permission removed** — no prompt; the speaker window opens
  on the current display and you drag it to a second screen. Fixes the macOS
  "notes land on the wrong monitor" bug by keeping open-notes and go-fullscreen
  as two separate gestures.
- **Canvas slide navigation**: arrow keys and the scroll wheel move between
  slides when nothing is selected (arrows still nudge a selected element).
- **Readable default text**: new text boxes and tables pick a colour that reads
  on the current slide, so they're never invisible on a dark deck.
- **Lines, curves & connectors**: lines and curves now edit with direct endpoint
  / anchor handles (no more box-resize-and-rotate); double-click a curve to add
  or remove points. Draw them by dragging on the canvas. New **connectors** snap
  their ends to elements and re-route automatically when those elements move.
- **Document properties**: `doc.meta` (author/company/subject/event/keywords),
  editable in About, usable as `{{author}}` / `{{company}}` / `{{subject}}` /
  `{{event}}` field tokens in any text.
- **Entrance speed**: per-element `fx.enterDur` ("Enter secs" in the panel).
- Live-collab UI hardening: the presence avatar strip caps at a few + a "+N"
  pill, the Live panel's people list scrolls, and join/leave toasts hush in a
  crowded room — so a busy shared deck can't break the topbar.

## [1.0.1] — 2026-07-20

- Cap the live-collaboration presence UI (topbar avatars, Live panel list,
  join/leave toasts) so a crowded room can't overflow the interface.

## [1.0.0] — 2026-07-20

- First 1.0 release. MIT-licensed; feature-complete slides app (charts, tables,
  media, morph, E2EE collab, i18n) with the signed self-update channel.

## [0.9.20] — 2026-07

- Audio: render the native control as-is; add an "insert media from a link"
  entry point.

## [0.9.19]

- Fix audio-player shape (don't wrap the native control in a box).

## [0.9.18]

- **Signed writes / enforced read-only tiers.** Rooms carry an ECDSA P-256
  writer keypair (public half in every copy, private half in writer copies
  only); the room id commits to the pubkey and the blind relay drops mutating
  frames without a valid signature. A read-only copy is a writer copy with the
  private key stripped — enforced at the edge, not by client courtesy. Three
  file modes now: presentation package, read-only live viewer, and writer.
  (Full design + threat model in `docs/collab-design.md`.)

## [0.9.15 – 0.9.17]

- Directional slide-in entrances (`slide-left/right/up/down`, x-channel).
- Second-screen speaker permission moved out of present into the editor's Slide
  panel; Presenter display folded into the Speaker-notes section.
- i18n: the new UI strings translated across all locale catalogs.

## [0.9.10 – 0.9.14]

- **Dynamic field tags** — `{{page}}`, `{{pages}}`, `{{title}}`, `{{date}}`,
  `{{time}}`, resolved at render time (page numbering re-flows as slides move).
- **Dual-screen speaker view**: notes open directly on a second display, via a
  one-click permission grant that sidesteps the activation deadlock.
- Dual-axis linked chart in the starter deck; scatter state; topbar regroup.

## [0.9.8 – 0.9.9]

- **Auto-save + local version history** (IndexedDB): a crash-recovery snapshot
  plus a capped version timeline; restore from the About dialog (undoable).
  Encrypted decks are never snapshotted to disk.
- **Live table→chart binding**: a chart can track a table (`chart.source`);
  edit the table's numbers and the chart follows.
- **System-clipboard copy/paste**: elements or whole slides, across decks and
  tabs; external images and text paste in. A `?` help overlay and richer
  tooltips.

## [0.9.6 – 0.9.7]

- **Dual y-axis charts** and a **visual chart editor** (structured UI over the
  option: type, series, per-axis min/max, an editable data grid).
- Variable-speed motion-path loops (per-lap easing + per-anchor speeds).
- Fixes for live collaboration and speaker-view while presenting in fullscreen;
  a "Live" status dot.

## [0.9.3 – 0.9.5]

- **First-class `table` element** — a real HTML table with inline cell editing,
  style presets, and a table→chart bridge.
- New charts inherit the deck's palette (`theme.chartPalette`, or derived from
  the accent); table→chart charts every numeric column.

## [0.9.0 – 0.9.2]

- **File modes**: read-only **player** files (boot straight into the show) and
  **password encryption** (`bento/enc` envelope, PBKDF2 + AES-GCM; the block
  stays spliceable).
- Live-by-default decks, gated so the anonymous demo never phones home.
- **AI-native**: an embedded agent briefing + cookbook, the `bento-deck` skill,
  and `window.bento.loadDoc` round-trip.

## [0.8.0 – 0.8.11]

- **Live collaboration (bento-sync)** — an in-house op-based CRDT with
  same-machine sync (BroadcastChannel) and an optional end-to-end-encrypted
  blind relay (Cloudflare Durable Object). Offline forks merge two-way. The
  saved file stays a complete standalone document.
- Offline mode, distributable templates, the Collaborate/Live UI, the Save
  menu, and identity (display name).
- Fullscreen presenting, responsive topbar, drag modifiers (duplicate,
  center-resize), swipe navigation, per-deck page sizes, and a mobile pass.

## [0.7.0 – 0.7.1]

- **charts-lite** — the in-house, dependency-free chart engine (bar/line/pie/
  scatter). ECharts/zrender removed (it was ~47% of the shell).
- **Compressed self-extracting shell**: runtime JS+CSS deflated into base64
  blocks with a ~1 KB loader; the `#bento-doc` block stays plaintext. Shell
  dropped from ~1.33 MB to ~373 KB.
- **AI round-trip**: copy/replace document JSON; the shell points agents at the
  document block and API.

## [0.6.0 – 0.6.2]

- **Internationalization** — the viewer follows its own locale; catalogs for
  Japanese, Simplified & Traditional Chinese, Spanish, French, German, Italian.
  Language never enters the document format.

## [0.5.0 – 0.5.5]

- **Signed self-updates**: launch-time (opt-out) and on-demand update checks,
  with a visible topbar affordance; ECDSA-signed manifest verified in-app.
- Identity/branding pass (Bento/Slides lockup, splash, About).

## [0.1.0 – 0.4.2]

- The showcase **starter deck** that doubles as the feature tour (id-continuity
  morph demo, chart data morph, speaker-notes tour).
- In-place **self-update** (rewrite the open file into a new version).
- The core editor, present mode, morph engine, the typography panel, shadows,
  and the midnight-and-peach identity.

---

*This changelog was distilled from the git history for the public launch. Tags
`v0.9.15`+ carry signed releases; earlier entries summarize the pre-tag commit
line. See [docs/RELEASING.md](docs/RELEASING.md) for how a release is cut.*
