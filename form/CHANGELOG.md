# Changelog

All notable changes to **bento/form**. The app version is baked into every
shell from `form/package.json`.

This file is per-app on purpose: an app must never describe another app's
changes. The repository root `CHANGELOG.md` is **bento/slides'**; nothing about
bento/form belongs there.

The format (`bento/form`, version `1`) is additive: every version opens files
from every earlier version, and unknown fields are preserved. Versions follow
`0.MINOR.PATCH` while pre-1.0.

## [Unreleased]

- **The recovery copy in this browser is more dependable, and you are told when
  there is none.** When the browser had closed its store, or could not open it,
  no copy was kept until you reopened the form. Now the next edit keeps one again.
  If the form is too large for a copy, or the device is full, it says so once.

bento/form has not been released yet.

- **Nothing goes missing when features meet.** A response that arrives while
  one of its questions is deleted keeps that answer: the import says how many,
  and Undo, a restored version or a recovered file shows it again. Improving a
  form with an AI draft keeps the branching, weights, feedback and unchanged
  translations of the questions that stay, and says so; a new form takes none
  of them, and says so first. A list
  pasted over default options keeps every option a rule names. A duplicated
  page's rules, recalled answers and translations are its own. A rule that
  tests a deleted option, and an ending that recalls a deleted question, are
  on the To-fix list. On a collector, "Clear and start over" and "Next person"
  go back to the opening language and view. "Present results" never shows a
  hidden field, a signature or a file. In Build, Ctrl+Z works with focus on a
  list, a switch or a tick box.

- **The new builder holds every editor.** On the outline / canvas / inspector
  builder, the Question tab has validation, a file's options, Insert answer…,
  what answers and options add to a calculation and quiz feedback; the Logic
  tab has conditions (on a calculation too), Go to a page based on the answer,
  After this page and the flow; the Form tab has closing, endings,
  calculations (with the note that weights travel in the copy), where
  responses come back, the collector's timings, Prefilled link…, Translate…
  and Design. Esc in a field and an input method's Esc leave the card open;
  the page title's two inputs stay in step; tabs keep their names when they
  show only icons; Tab through a title selects nothing; a card's picture
  follows the inspector; a collector's next person starts on the form's own
  view; Replace questions never takes a theme or settings beyond the prompt's
  from a pasted reply.

- **Themes and one question at a time meet the rest.** The trust line and
  the closed notice sit in the themed header card; the closed screen, every
  ending, the receipt, "Email my response" and the quiz review are drawn in
  fill's column as cards; one question at a time skips hidden fields; the
  signature pad and the file picker take the theme's corners and mark; a
  kiosk collector's start screen is the form's themed header card; the
  device preview's Dark draws the theme as it looks in dark mode, and its
  phone frame lays out like the new narrow rules. Settings that are not an
  object are now dropped (reported) on opening.

- **Kiosk, Email my response, device preview and Draft with AI work with the
  rest.** A kiosk collector goes back to its start screen in the language it
  opened in (the form's and the buttons'), shows the start screen's title in
  that language, and a closed form shows its closed screen instead of a Start
  button and never warns "Are you still there?"; the count of responses on the
  device updates the moment a reopened collector finds the ones it kept. The
  done screen keeps one order: the ending, the score, "Email my response" and
  its note, then the question-by-question review; the owner's preview mirrors
  it. "Draft with AI…" describes signature, file and hidden items and every
  validation rule an item may carry, so a drafted form can use them.

- **The features work together.** Where the form features meet, each now
  knows the others: a translated label that recalls an answer is translated
  first and then filled in, and a translation that dropped a `{{…}}` shows the
  base text instead; endings, the closed message, pattern hints and quiz
  feedback are translatable (a graded copy carries no feedback translations);
  an ending fills in its score, then the answers it recalls; the receipt, the
  blank form, the still, the quiz review and the score report print a
  signature by its name and a file by its name and size, never their bytes,
  resolve recalled labels and leave hidden fields out; Results' filter,
  Individual view and Present results show calculations, the language, a
  signature drawn and a file as a Download button, and name a hidden field
  and a recall token as the owner reads them; a collector's next person starts
  in the language it opened in; a form copy shows its key fingerprint once;
  the Send sheet and the shortcuts sheet know the later checks and keys.
- **Present results to a room.** A "Present results" button on Results
  opens a full-screen presentation (the Fullscreen API where the page may
  use it, else a full-window overlay): a title slide with the form's name,
  the number of responses and "Answers are sealed: only this file can read
  them", then one slide per question with its label large, its count of
  answers and its chart at presentation size (columns, the Net Promoter
  Score, ranking bars, the grid as a heatmap), and for text questions a wall
  of the newest twelve answers, each clipped and shown as text, a new one
  coming in at the head as the oldest leaves. Email and phone answers are
  contact details for the owner, not the room: their slide shows the count
  and never the answers. Slides'
  keys: Right / Space / PageDown on, Left / PageUp back (the arrows mirrored
  right to left), Home / End, Esc leaves and hands focus back to the button;
  Tab stays inside. "Hide answers" keeps the question and its count and
  hides the chart until it is pressed again. Response codes pasted anywhere,
  or files dropped, while presenting are imported through Results and the
  slide on screen updates in place (codes pasted in quick succession are
  taken one after another, none turned away), its count and columns growing with a
  short transition that reduced motion turns off, so an organiser can
  collect codes at an event and show the tally. The Results filter applies,
  and test responses are always left out. Light and dark, high contrast and
  forced colours, a 16:9 screen and a phone held upright.
- **Results that read at a glance.** Every question gets a chart under its
  text bar list (which stays, so nothing is told by colour alone): a ring for
  choice, dropdown and yes / no, columns for checkboxes (most chosen first),
  a histogram for scales, ratings and number answers, a Net Promoter Score
  for a 0..10 scale (the number, a stacked bar and the three groups in
  words), a small bar per ranked option, and a heatmap for a grid. A
  responses-per-day timeline leads the summary, labelled as the
  respondent's clock (by month past a year, by year past twenty). Light and
  dark each have their own colour steps; right to left, the charts read from
  the right, and a chart's labels, the author's words, keep their own
  direction. A stranger's answer or clock can be any finite number, so a
  number answer of 1e20 or 1e308 still gives a few columns and a clock off
  by millennia is left out of the timeline, rather than hanging Results.
  A filter narrows Results by date range, by one answer ("Pet is Dog",
  "Drinks includes Tea") and with or without test responses (left out by
  default), says "Showing N of M responses", and applies to the summary, the
  table, the new Individual view, Export CSV and the bento/dash hand-off. It
  is view state and never saved into the file. The new Individual tab shows
  one response at a time: Previous / Next or the arrow keys (mirrored right to
  left), "Response 3 of 40", a search that narrows to responses containing a
  text, the score of a quiz, and the same Test and Delete as the table.
  Printing Results gives a clean summary without the app's chrome, and
  "Print this response" prints just the one.

- **Start from a template.** "New form from template…" in the owner file's
  menu (and "Start from a template…" on the sample form a fresh shell opens
  with) opens a gallery of eight ready-made forms: event RSVP, customer
  feedback (a 0 to 10 score with follow-ups that depend on it), job
  application, order form, a graded quiz with an answer key, a health intake
  with consent, a course evaluation and the team picnic sign-up. Each card
  shows a name, a line on what it asks and how many questions; the arrow keys,
  Home and End move between cards, Enter chooses, Escape closes, and on a phone
  the gallery is a scrolling sheet. Choosing writes a NEW owner file (its own
  docId and its own key, minted as "Duplicate as new form…" does) and says so;
  the form open now is never replaced. Every template gets fresh ids each time,
  with its conditions and answer key following them. The new file is written
  without the open file's password: it holds nothing that password guards.

- **A thumbnail, paper, a receipt, and the trust line.** Every saved form
  copy and collector carries a still for file managers that run no script
  (Finder, Files, preview panes): the title, the description and the first
  page's first questions, options (a grid's rows) as bullets. An owner file's still is its
  title and question count only (never an answer, a label or the key), and a
  password-protected owner file carries none. "Print blank form…" (the owner
  menu, and a printer button in a form copy's header) prints every page and
  question as paper: empty circles, boxes, ruled lines, numbered scales, a
  grid for a matrix. After Submit, "Print my answers" prints the questions and
  the answers given and the time they were sealed, with no e-mail needed. A form copy and a collector now say
  "Your answers are sealed: only the form's owner can read them." with the
  collection key's fingerprint, and the owner's Results shows the same
  fingerprint to compare. No format change.

- **Response validation and closing a form.** A checkbox question can ask for
  at least, at most or exactly N ticks; a short answer or paragraph can ask
  for a shortest length and a format (digits only, letters only, letters and
  digits, or a custom pattern with the author's own message on a mismatch); a
  number can ask for whole numbers; a date can have an earliest and a latest
  day. Each rule is said under its question before anyone answers, and the
  matching message shows on Next or Submit. Settings gain "Accept responses"
  and "Close on": a closed form copy or collector shows the closing message
  (yours, or a default) instead of its questions, while the owner's Preview
  still lets you try it. Results mark responses timed after the closing time,
  and say that the time is the respondent's clock. Patterns are checked for
  shapes that could hang a respondent's browser and are not used if unsafe
  (the builder says which); a pattern with several open-ended repeats is only
  run on answers as long as it can read in about a tenth of a second. The
  digits, letters and letters-and-digits formats accept any script's digits
  and letters, including the marks that complete them. Older builds open
  these files and simply do not enforce the rules.

- **Calculations and outcome scores.** Settings has a Calculations section:
  add a variable ("Score", "Total", "Cat points"), give it a start, and each
  choice, checkbox and dropdown option gets an "Adds" row, a yes/no question
  "Yes adds" / "No adds", and a number, scale or rating "The answer times this
  adds". Only the answers the respondent was shown count: a skipped page adds
  nothing. Every condition editor (show if, after this page, endings) lists
  the calculations after the questions, so an ending can be "show when Cat
  points is more than 1" (a personality quiz) and a page can be skipped by
  score. `{{var:<id>}}` in an ending's title or text, or in the confirmation
  message, shows the value after Submit ("Your total: 42"). Results gain a
  column per calculation in the Responses table, the CSV and the bento/dash
  export, and a mean / median / lowest / highest block in Summary. The builder
  warns about a calculation nothing adds to and about a reference to one that
  is gone, and says that what each answer adds can be read in the form's file,
  where a graded quiz's points cannot. New optional fields `FormDoc.vars`, `Option.add`, `Item.addYes`,
  `Item.addNo` and `Item.addAnswer`, and conditions whose `q` is
  `var:<id>`; plain numbers only, never an expression (DECISIONS.md
  2026-12-21).
- **Branching and endings.** After each page the builder offers "After this
  page": rules of the form "If [question] [is] [answer] go to [a later page |
  Submit]", and where to go otherwise. A yes/no, choice or dropdown question
  has "Go to a page based on the answer", which makes one rule per answer. The
  respondent follows the path: Next takes the jump, Back walks the path back,
  the progress counts only the pages they will see, and a skipped page's
  answers are not kept and its required questions do not block Submit. Rules
  only ever go forward, so a form cannot loop. Endings (in Settings) replace
  the confirmation message after Submit with the first whose condition holds:
  "Thanks, see you there" for one answer, a different word for another. A
  Flow overview lists where every page can go, and the builder warns about a
  rule to a missing or earlier page, a condition on a later question, and a
  page no path reaches. New optional fields `Page.jumps`, `Page.next` and
  `endings`; an older build keeps them.
- **Keyboard shortcuts sheet, and an accessibility audit.** Press "?"
  (anywhere but a text field) or choose "Keyboard shortcuts" in the More menu
  for a sheet of the keys that work in the view on screen: General, then
  Building, Filling in or Results, with Ctrl or ⌘ as this computer has it.
  Form copies and collectors open it with "?" too. No single-letter shortcut
  was added. Fixed on the way: a date or time field lost its focus ring on
  its last stop (and showed nothing under forced colours), the results' panel
  never showed one, and the form's title in the bar now takes its own
  direction in a right-to-left language. A new browser rig audits every view
  for names, ids, Tab order, focus rings, target size, reflow, direction and
  contrast in light and dark.
- **Signature and file-upload questions, sealed end to end.** Two new
  question types. A **Signature** is drawn in a box with a mouse, finger or
  pen, or signed by typing a name (the keyboard way), with Clear. A **File
  upload** takes one small file (up to 128 KB, or less as the owner sets, of
  the types the owner lists): the respondent sees its name and size and can
  remove it; a wrong type or a file too large is refused before it is read.
  Both travel inside the sealed response, so only the owner file can read
  them, with no account and no cloud drive. The owner's results draw each
  signature (rebuilt from strictly parsed numbers, never from the stored
  text) and offer each file as a Download, saved byte for byte under a safe
  name and never opened inline. The CSV and the bento/dash workbook say
  "signed" and the file's name. Format: additive; a file answer is shaped so
  that an owner file opened by an older build still keeps it. A file's name
  and a typed name never carry direction marks that could disguise them, a
  long or CJK typed name is fitted into the box, and a refused pick on an
  optional file question never blocks Submit. A file that takes a while to
  read says so and can be removed, Next and Submit wait for it, the language
  picker is off meanwhile, and on a collector it is dropped
  when the form is cleared, so it never joins the next person's response. The
  file card's hints read at
  4.5:1 or more in dark mode too.

- **Answer recall, hidden fields and prefilled links.** A question's label or
  help, a text block or the confirmation message can recall an earlier answer:
  "Insert answer…" beside the field puts a token `{{<question id>}}` at the
  caret, the builder shows what respondents will read ("Hi [Q1: Your name]"),
  and fill mode shows the answer as text (option labels for choices, the text
  or number as typed), updated as the respondent types. A token naming a later
  or missing question reads as a blank and is listed under "To fix". A new
  **Hidden field** shows nothing to the respondent; its value comes from the
  link and is sealed with the answers, and Results, the CSV and the bento/dash
  hand-off show it under its name. A form copy (and Preview) reads the link's
  `#name=value&…` ending to fill hidden fields and text, number, date, choice
  (by option id or exact label), checkbox and yes/no questions; a draft
  already typed wins, values are checked like any answer, and the file never
  writes the ending. "Prefilled link…" in Settings builds that ending. On a
  collector each new person starts from the link's values again, never from
  the last person's edits, and the confirmation left on screen for them
  recalls nothing. Results and exports keep the raw label: the screen
  reads a token as `[Q2]`, the CSV keeps `{{id}}`.
- **Forms in several languages.** ⋯ → "Translate…" opens a side-by-side grid:
  the base text of every string the form shows (title, description, page
  titles, questions, help, options, matrix rows, scale ends, confirmation)
  with its translation beside it, a count of what is still to do per language,
  and "Copy for translation" / "Paste translation…" as JSON for a translator
  or an AI. A form copy's header then lists the form's own languages, each
  named in itself; it opens in the reader's browser language when the form
  has it, and switching changes the questions and, where bento/form has a
  catalog, the buttons too. A string not yet translated shows its original.
  The form is marked with the language it is showing, so a screen reader
  reads it in that language, and a right-to-left language (Arabic, Hebrew…)
  lays the form out right to left even without a catalog for its buttons.
  A collector remembers no one's choice: Next person starts in the language
  it opened in. Answers are still keyed by id, so responses in every language are counted
  together; each records its language, shown in Results and as a `language`
  column in the CSV and the bento/dash hand-off. Format: `languages` and `tr`
  (additive; left out of the revision).
- **Version history.** The owner file's menu gains "Version history…": the
  versions this browser kept of the form (one as you edit, at most every two
  minutes, and one at every save), newest first, each with its time, its
  question, page and response counts. Choosing one shows its questions;
  "Restore this version" brings them back as one step that Undo takes back.
  Responses never roll back: every response in the file stays, including ones
  that arrived after that version, and a version keeps only how many
  responses there were, never the answers. Nothing is kept, and the kept versions are
  deleted, while a password is set; a form copy and a collector have none.
- **Send this form.** A Send button beside Save (and "Send this form…" in
  the menu) opens a sheet that walks the owner through handing the form out
  with no server: save the form copy (one click, under the file name shown),
  the ways a file travels (email attachment, shared folder or chat, USB
  stick, any web host or intranet page), the shared-device collector, how the
  answers come back (a response file or code, imported in Results), and the
  key fingerprint. "Copy message" copies a ready-to-paste invitation in the
  reader's language: the title, what to do, the fingerprint and how to send
  answers back, and nothing private. The sheet lists the builder's warnings
  with a way back to Build, says when a quiz's answer key travels in the copy,
  and says that a password-protected owner file's copy is never encrypted. A
  form copy now shows the same key fingerprint at its foot, so the people
  answering can check the form is the owner's. No format change.

- **Quiz feedback and score reports.** A quiz question gains "Feedback when
  right" and "Feedback when wrong" (new item fields `feedbackRight` /
  `feedbackWrong`, which travel exactly as the answer key does). A practice
  quiz's done page now goes over the answers question by question after the
  score: right or wrong (a mark and a word), the answer given, the right
  answer when it was wrong, the points and the feedback. For a graded quiz the
  owner's Responses table gains "Score report…" per response: a printable
  sheet that "Save score report" writes as a small static HTML file with no
  script, holding that one response, to hand back to the person who answered.
  The Summary names the most missed questions and says under each graded one
  how often it was answered right.
- **Draft with AI…, with no network and no vendor.** The owner file's menu
  opens a dialog: describe the form you want, choose "New form" or "Improve
  this form", and "Copy prompt" copies a self-contained prompt for any chat
  assistant (the description, the format generated from the model's own
  constants, and, to improve, the current questions without key, identity or
  answers). Paste the reply back, fenced or wrapped in prose: it is read like
  a file's form (refused with the reason, repairs reported) and previewed with
  its title, page and question counts and what needs fixing. "Replace
  questions" is one undoable step that keeps this file's identity, key and
  responses, and warns first, with the count, when answered questions would
  disappear; "Save as new form…" writes it as another owner file. A reply can
  never set the docId, key, responses, copy marks or the file's encoding
  tags: they are dropped and named. Of the settings it can change only the
  confirmation message and the page counter; every other setting and field
  stays as the file has it. The prompt holds only what a draft can change, and
  when that includes a quiz's correct answers the dialog says so before you
  copy it.
- **Preview at phone, tablet or desktop size.** The owner's Preview tab gains
  a Desktop | Tablet | Mobile switch (a radio group: arrow keys move and
  select) and a Dark toggle. Mobile draws the form in a 390px screen and Tablet
  in a 768px one, framed like a device and centred, and fill mode lays out in
  it exactly as on that device even on a wide window: the narrow rules follow
  the screen (CSS container queries), a grid becomes one group per row, the
  ranking's buttons drop under the name, 44px targets, no sideways scroll.
  Dark shows the form as a respondent whose system is dark sees it. Answers
  typed into the preview survive a change of size. The choice is this
  viewer's, kept in the browser (`bento-form-preview`), never in the file.
- **Email my response.** Build's settings gain "Responses come back to
  (email, optional)". When it is set, a form copy's confirmation screen leads
  with "Email my response to <address>": a mailto: link whose body is a short
  sentence and the sealed response code, so the email provider carries only
  ciphertext. A response too long for an email link (over 6,000 characters)
  downloads the response file first and the email asks for it to be attached;
  on Windows, where Chrome and Edge open no email link that long, every
  response goes that way.
  The address is checked again when the form is shown, and one carrying
  `? & # %`, a line break or anything outside a plain address is not offered.
  The owner's preview shows the action switched off; a collector never offers
  it. Results' empty state names the address, and pasting a whole email
  (headers, quoted-printable soft line breaks, "> " quoting, hard wraps) still
  finds the code. New format field `settings.returnTo` (additive).
- **Kiosk mode on a collector.** For events, clinics and fieldwork on one
  shared device: the collector now rests on a start screen (the form's title
  and description, a big Start, and how many responses this device holds, as a
  count). An unfinished form left alone for 3 minutes asks "Are you still
  there?" with a 30 second countdown and an "I'm still here" button; when it
  runs out the answers are dropped unsealed and the start screen comes back in
  the device's own language, scrolled to the top, with nothing typed left in
  the page or any storage. Once a response is kept, the confirmation counts
  down 10 seconds and returns to the start by itself ("Start now" goes at
  once); a response that is not
  saved yet, or still being saved, holds it there. A "Full screen" button sits
  in the collector's bar where the browser offers one. Build's settings set
  both timings (`settings.kioskIdle` minutes, `settings.kioskReturn` seconds,
  0 = off), additive and bounded.
- **The Design panel.** The builder gains a Design section: the six theme
  presets as swatches (one radiogroup; arrow keys choose), accent and
  background colour pickers with a hex field that say beside each colour
  whether it passes WCAG AA, with the ratio ("AA ok (5.9:1)", or "Too low:
  1.0:1, needs 3.0:1", in which case respondents see the default), font,
  corners and header selects, a "One question at a time" switch with a line
  on what it does, and a live preview card of the form's title and first
  question in the theme. Every choice is one undoable change; Reset puts the
  theme back to the default. A colour that will not be used is kept and
  warned about, never refused. The verdicts are announced only when they
  change, and on a phone every swatch, picker and the switch is a 44px
  target. No format change.
- **Building fast.** Type "/" in an empty question (or on a page's Add
  question button) for a menu of every type that filters as you type; arrows
  and Enter choose, Esc closes and never takes an IME composition's Esc. Paste
  several lines into an option and each becomes an option, list markers
  stripped. Paste an outline ("1. Question?", "- option", "[ ]" for
  checkboxes, a trailing "*" for required) onto the form or into an empty
  question and it becomes questions, with a note of how many; plain lines
  pasted into an empty question keep the type already chosen for it, and a
  letter is read as a list marker only in a run from "a", so "J. K. Rowling"
  keeps its initial. Pages can be
  duplicated, their inner conditions following the copies. In the outline,
  Ctrl/Cmd-click, Shift-click and Shift+Arrow pick several items for Make
  required / optional, Move to page…, Duplicate and Delete (which asks with the
  count); a right-click, Shift+F10 or the context-menu key on a row or a card
  offers the same. Each action is one undo step. No document format change.

- **Responses as a bento/dash workbook.** The owner file's menu gains "Copy
  responses for bento/dash" and "Save responses as a bento/dash data file…":
  the counted responses as one dataset with typed columns (numbers, dates,
  yes/no, categories in the question's option order), ready for bento/dash's
  "Replace from JSON…". Whatever a respondent typed arrives as text and never
  as a formula; test responses are left out, as in the CSV.

- **First slice: a form that is a file.** One HTML file builds a form (text,
  paragraph, choice, multiple choice, dropdown, scale, number, date and note
  items over several pages, with show-when conditions and an optional quiz),
  previews it, and collects its responses. "Save form for respondents…" writes
  the copy people fill in, without the private key or the answers. Submitting
  seals the answers so only the owner file can open them, as a
  `.bento-response` file or a pasteable code; the owner file imports them,
  summarises them and exports CSV. No network code: a form never phones home.
- **Password protection for the owner file.** "Set password…" in the menu
  encrypts the file that holds people's answers (`bento/enc`): it then opens
  at a password gate, every save stays encrypted, and the browser keeps no
  plaintext recovery snapshot of it. "Change password…" and "Remove
  password…" follow. The form copy for respondents is never encrypted and
  never carries the password. The first response to arrive suggests setting
  one, once. A lost password cannot be recovered by anyone.
- **More question types.** Yes / No, Rating (numbered 1 to a top of 3 to 10),
  Ranking (move up / move down buttons, no dragging; the starting order is not
  an answer until something moves or "Keep this order" is ticked), Grid (rows
  against columns, one or several answers per row; a real table that becomes
  one group per row on a phone), Time, Email, Web address, Phone and Consent,
  plus an optional "Other" with a text field on multiple choice and
  checkboxes. Each is in the builder, fill mode, the summary and the CSV.
  The email, web address, phone and time checks are format checks only. All
  of it is additive to format version 1: a form that uses none of it is
  unchanged, and so is its revision. A question of a type this build does not
  know no longer blocks Submit when it is marked required.
- **A collector for one shared device.** "Save collector for one shared
  device…" writes a copy for a tablet, a front desk or fieldwork: fill in,
  Submit, "Next person". Every response is sealed at Submit and only the
  sealed envelope is kept, so the device cannot read what it has collected and
  a lost one gives nothing away. No drafts are kept, browser autofill is off,
  and "Clear and start over" blanks a half-filled form. Responses are kept in
  the browser until the file is saved, and in the file after each response
  once Save has picked it (where the browser can rewrite a file). The owner
  file imports the collector file itself, or the responses file it saves.
- **Eight more languages.** The builder, the results and, above all, the form
  people fill in now read in Japanese, Simplified and Traditional Chinese,
  Spanish, French, German, Italian and Portuguese as well as English. The
  language follows the reader and is never written into the file: the owner
  picks it in the ⋯ menu, and a form copy or a collector offers it in its header, where
  changing it keeps the answers typed so far. What the author typed is shown
  as written.
- **Fixed: a collector open in two windows could lose responses.** If one
  window saved over the file another had saved, the other's responses were
  erased from it without being read, while that window still counted as saved,
  and its next save to the file was refused for good. The save after a Submit
  could also leave out what another window had kept in the browser. Now a
  collector reads its file and the browser's copy before writing, keeps
  everything from both sides, and reads the result back before it says
  "Saved". A file that is not this same collector, cannot be read, or leaves
  no room is left untouched, and the next Save asks for another. While a
  response is in the window and nowhere else that can be checked, a warning
  stays on screen with a button to save the responses as their own file, and
  closing the window asks first. A download does not count as saved. The
  language picker is off while a response is being sealed, and that now has
  tests.
- **Fixed: a collector could wait for another window's save without saying
  so.** If one window's save did not finish, every other window's Submit and
  Save waited behind it with no warning, and the stuck window could still say
  "Saved". Now Submit only seals the response and clears the answers. A window
  waits up to 8 seconds for another window's save, then writes nothing and
  says "Not saved yet", with "Try again" and "Save responses…". The next person
  can start once the response is kept, or once somebody has checked the
  downloaded file. A save that takes longer than 8 seconds is never cancelled,
  but a warning shows while it runs, and an old "Saved" is cleared when a new
  save starts. A save that never finishes still holds the other windows up
  until its window is closed. In a browser without Web Locks, use one window.
- **Themes, one question at a time, and a new look for fill mode.** A form
  can carry a theme (`theme` in the document: an accent and a background as
  `#rrggbb`, a font, corners and a header style), and six built-in ones
  (Paper, Ocean, Forest, Sunset, Ink, Mono) are ready for the builder to
  offer. Fill mode checks every theme colour for contrast before using it: a
  background the text cannot be read on, or an accent that does not stand out,
  is replaced by the default, and the owner's Preview says which. A light
  theme gives way to a reader who uses dark mode. A theme does not change the
  form's revision, so restyling a form does not set apart the responses
  already collected. Fill mode is now a header card, one card per question, a
  progress bar under "Page 2 of 4", options that are whole rows with a
  heavier frame and bolder words when chosen, and a larger Submit.
  **One question at a time** is a second way to answer the same form: the
  owner picks where it starts (`settings.oneAtATime`), and the respondent can
  switch either way. Enter goes on (Shift+Enter is a new line in a
  paragraph), a letter picks the option marked with it while the question has
  focus (Next and Back put it there, and the letters show only then), Back
  returns, and
  questions that do not apply are skipped. Validation, sealing and the
  response are the same in both.

- **A builder laid out like bento/slides.** The questions now sit in an
  outline on one side (pages and questions, numbered, with their type, a mark
  for required and conditional ones, and what still needs fixing), the form in
  the middle as respondents will see it, and an inspector on the other side
  with Question, Logic and Form tabs. The selected question edits in place on
  its card; the others show a picture of their control. The bar carries insert
  tools for the common question types, a menu of every type and Add page, with
  names in tooltips; a new question lands right after the selected one.
  Questions reorder by dragging their outline row, by Alt+Up and Alt+Down on
  it, or from the card. Both side panels resize and fold away.

