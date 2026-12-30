# Changelog

All notable changes to **bento/dash**. The app version is baked into every
shell as `APP_VERSION` (from `dash/package.json`) and shown in the About
dialog; a shipped file updates itself through the signed release channel.

This file is per-app on purpose. The notes ride inside the **signed** update
manifest and are what someone reads while deciding whether to rewrite their
file, so an app must never describe another app's changes.

What was written down while it was being built is in [HISTORY.md](HISTORY.md).

The format (`bento/dash`, version `1`) is additive and stable: every version
below opens files from every earlier version, and unknown fields are preserved.
Versions follow `0.MINOR.PATCH` while pre-1.0.

## [0.3.0] — date of the release

The first release of bento/dash: spreadsheets, tables and dashboards, in one file.

- **A whole workbook is one HTML file you own.** The sheets, the reader and the
  editor in a single file. Open it in a browser and work; mail it, and the other
  person can read and edit it. No account, no server, nothing to install.
- **Spreadsheets with the formulas and keys you know.** More than 230 functions, among them
  XLOOKUP, FILTER, LET and LAMBDA, with help while you type. Fill, insert and
  delete rows and columns, cut and paste, merge, freeze, group, protect, name
  ranges: formulas follow, as they do in Excel. Find and replace, on one sheet or all.
- **Datasets: tables where every column has a type.** Money, dates, choices, tags,
  links to other tables, lookups, ratings. Look at the same rows as a grid, a
  board, a calendar, a gallery or a form.
- **Pivots, charts and conditional formats that stay live.** Make them from a
  dataset or straight from cells; change a number and they change. Filters and
  sorting work on both kinds of sheet.
- **Dashboards and stories.** Put figures and charts of your datasets on a page and
  filter all of them with a click, or walk people through the numbers step by step.
- **Work together, end-to-end encrypted.** Invite somebody and you both work in the
  same sheets, live. The relay in between cannot read them. Undo takes back only
  what you did. A workbook that nobody has shared joins no session.
- **Excel files come in and go out.** Formulas, formats, tables, charts, checks on
  input and conditional formats. A list says what does not come along, before you
  export and after you import. CSV works too.
- **SQL over your sheets.** Ask the workbook a question in SQL, and keep the answer as
  a table that works itself out again when its source changes.
- **Where dash can tell that something is wrong, it says so.** On a spreadsheet, a
  formula that cannot be read is not entered, and you are told why. A file that is
  damaged in places opens all the same where it can.
- **Comments, notes and version history.** Threads on cells, short notes, and earlier
  versions kept in your browser. In a shared workbook an earlier version is put back for
  everybody, and one click undoes it for everybody.
- **It prints.** With page setup, titles on every page and a print area.
- **A password, if you want one.** The file is then encrypted, and no readable
  copy stays in the browser.
- **Nine languages, light and dark.** English, Deutsch, Español, Français, Italiano,
  Português, 日本語, 中文 (简体 / 繁體). Numbers follow the reader.
- **Made for AI agents too.** The document is readable JSON at the top of the file,
  and `window.bento` reads and edits it in an open page.
- **Signed updates that you apply.** A saved workbook asks once, when it opens,
  whether there is a newer version, and sends nothing about you or the document.
  You can turn that off, or turn on Offline mode: click the bento/dash mark, then
  Settings.

Good to know before you rely on it:

- **Not checked in Excel itself.** Formulas were checked against Microsoft's own
  pages, and exported files with other programs. Look an important file over after
  it went across, and keep the original.
- **Left behind on the way from or to Excel:** macros, slicers, pictures, shapes and
  text boxes, colours that belong to the workbook's theme, comments (notes come
  along), dashboards, stories, and pivots as pivots (they go out as the values they
  show). 3D and some other charts come in as the nearest kind. The list names these; finer
  things of the look, such as patterns, can be missing without being on it.
- **Formulas are written in English in every language**: `SUM`, not `SUMME`, with commas
  between the parts and a point in numbers. In a cell by itself 12,5 is read as you
  write it.
- **Codes stay as they are.** A CSV column with a value like `02134`, `+41446333830` or a
  card number of 17 digits in it comes in as text, and the list after the import says so.
  Digits that a number cannot hold also stay as they are when you type or paste them.
  Whatever is no number in a column of numbers comes in as the text it is, marked at its
  cell, and never as a blank.
- **A number written as text, in a column of numbers, is that number.** `2` counts in the
  sum there however it came in; `007` and whatever stands in a column of text stay text.
- **Percents among other numbers, in a CSV file.** Where at most half of a column's
  numbers have a % sign, the column comes in as numbers and 12% as 0.12, beside a 14
  that stays 14. That is its value, but the list after the import does not say so.
- **Dates show as 2026-03-14.** On a spreadsheet you can give them another format, in a
  dataset not yet.
- **To work with somebody, send a copy from the Share button.** Keep your own file for
  yourself: once a workbook is shared, it is the owner's file. Save it after you
  share, so that it goes on belonging to the shared workbook.
- **A copy made before you first share a workbook is a workbook of its own.** It does
  not join later; send its reader an invite.
- **Two people in the same cell at once.** One version stands, the same for both, and it
  is not always the later one. dash tells the other person what they had written, and
  puts it back with one click. The notice is there while the window is open: answer it
  before you close dash. The look of a cell and its note count as one thing: change
  both at the same moment and one is lost.
- **Typing in a row that somebody else is just deleting.** The delete stands, and dash
  tells you what you had typed. If they take the delete back, your text comes back with
  the row, unless you had closed your window by then.
- **The file of a workbook that is or was shared can still hold some of what was
  deleted**, such as the name of a measure or a named range. "Save as new workbook…"
  makes one without it.
  Two more that people do not see but that a shared workbook sends: what was in a
  column before it became a lookup or a rollup, and what somebody typed and removed
  while sharing was stopped, if they share again without closing the workbook. What was
  deleted before a workbook was first shared is not sent.
- **Everybody you invite to edit can edit everything.** Protecting a range guards
  against slips, not against people. For somebody who should only read there is a
  reading copy, or a view-only copy that follows live.
- **A lost password cannot be recovered.** Nobody can open the file then. A workbook
  with a password also keeps no crash-recovery copy and no earlier versions, so save
  often.
- **Large workbooks.** 100,000 rows open in one to three seconds. With 100,000 formulas
  a file takes some seconds to open and an edit can take two; an export to Excel
  takes longer still. A very large file has no crash-recovery copy, and you
  are told.
- **Saving into the same file needs Chrome or Edge.** Other browsers download a new
  copy each time.
- **An error in a cell gives its name only**, such as `#VALUE!`. Messages about SQL are in
  English in every language.
- **Tested in Chromium.** Firefox, Safari, phones and screen readers have had much
  less testing. An empty workbook is about 1.2 MB.
