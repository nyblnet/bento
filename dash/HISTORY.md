# How bento/dash came to its first release

The working notes of its development, July to December 2026, newest first, as
they were written. Nothing here was ever published: "0.3.0" and "0.2.0" were
names for stretches of the work, and the tags `dash-v0.1.0` and `dash-v0.2.0`
have no release. "Fixed" means fixed before anybody had it. What a reader gets
is in [CHANGELOG.md](CHANGELOG.md).

## [0.3.0] — unreleased

The version that came out of watching somebody use 0.2.0.

- **Start empty.** When dash opens with its example, a line at the foot of the
  window says so. Start empty there leaves one blank spreadsheet, without a
  question, and ⌘Z brings the example back. The command is in the Save menu too,
  where it was called Start from scratch and left a dataset; it asks first when
  the workbook is yours.
- **The Save menu shows its words again.** In a window narrower than a very wide
  one its rows were only signs.
- **Undo brings every measure and view back.** When one step took away several of
  them, or one of them with other things, those before the last did not come back.
- **The command search has Set a password… and Save as new workbook….**
- **The list under Share** has the order and the signs of slides and spaces, and
  Reset access is in it only once the workbook has been shared. Where the bar has
  no room, Save and Share give up their words before anything else is moved away.
- **What people do at the same moment, or while somebody is away, ends the same for everybody in more cases.** A table that
  was deleted and brought back could have its columns in another order for who had been away, or lack
  something typed into it. When two people each deleted one of the last two tabs, copies could show
  different ones. A row put in beside one that had been deleted and brought back could stand elsewhere for the others.
  Numbers, checkboxes and percents could stand as text in a column whose type somebody had changed and changed back, and were in no sum.
  Columns of ✓ and ✗ made checkboxes had them all unchecked. A link that somebody edited while a colleague made its column plain
  could stand there as row numbers, and text written the other way round was not to be seen. When a column becomes one of
  dates, it says how many times of day were left out. Names pasted into a link column that are no record's, or two
  records', are kept and shown, and it says in how many cells; they were dropped, or the first one was taken.
  An undo after a cut and paste could write the old place into a formula. Versions before
  this one are in no room with it; their files open.
- **Find looks in spreadsheets too.** Ctrl+F finds in cells, in the answers of formulas and
  in the tables on the sheet, on this sheet or on all of them, as it shows or in the
  formulas. It goes on from where the cursor is; F3 and Ctrl+G go to the next one. What a
  hidden row has is counted and said. Replace writes as if you had typed it: 50% becomes 60%,
  a day stays a day, `007` a text. Formulas, protected cells and what a rule refuses are left
  alone, and it says how many. All of it is one step to undo.
- **The recovery copy in this browser is more dependable.** When the browser had
  closed its store, or could not open it, no copy was kept until you reopened the
  workbook. Now one is kept again soon after. If the workbook is too large for a
  copy, or the device is full, you are told once, and whether your changes are
  in the file.
- **Cut and paste takes along what points at the cells**, as in Excel. A formula that counts
  with a cell goes on counting with it where you paste it, on every sheet; so do names,
  charts, the print area, checks on input, conditional formats and pivots. A formula about a
  cell that you paste over shows `#REF!`. One undo takes back the cut and the paste.
  Pasted in another window nothing follows, and that is said.
- **A pivot goes along to Excel with the values it shows**, on a plain sheet at its place:
  headings, totals and number formats as on the screen, and days, times and percentages as
  what they are. The list before the export says that the pivot itself stays behind.
- **To Excel: a day before 1900, or 30 February, stays the text that it is.** It went out as
  another day. And a cell that reads a column of a linked table goes out with its number.
- **57.5% is 58%** in a column of percentages without decimals, as in Excel; it was 57%.
- **Format as table** keeps the numbers of cells that read a linked table.
- **A pivot of a Yes/No column shows numbers.** The sum of three that are Yes was ✓.
- **A pivot straight from cells.** Stand in a list on a spreadsheet, or select it, and
  press Pivot. It is live: a number that changes in a cell changes in the pivot, and
  its range moves with rows and columns. A field stays its column when you give it
  another heading. Headings that are missing or doubled are named. Write `A:D` as the
  range, and what you add below is in it. A row with nothing in it is no record; Excel
  shows a group “(blank)” for it.
- **Conditional formatting on a spreadsheet**, for any range of cells: greater than,
  between, texts, the top ten, above average, duplicates, dates, colour scales, bars,
  icons, and a formula of your own such as `=$C2>100`. It is in the Format panel. Rules
  move with their rows and columns, go along when you copy, cut or fill, undo in one
  step, and print (bars and icons do not).
- **Conditional formats of an Excel file come in and go out again**, in their order and
  with "stop if true". What dash has no word for is counted and said.
- **Fonts and sizes.** A cell has a font, a size from 1 to 409, can be struck out
  (Ctrl+5) and says whether its text stands at the top, in the middle or at the
  bottom. A row grows with larger letters and goes down again with them; a height you
  set yourself stays, until you double-click the row's edge. They print,
  go to Excel and come back. A font this computer lacks is shown as a like one, and
  its name stays.
- **An Excel file looks more like itself**, and what of its look does not come along
  is said: colours of its theme, words with a look of their own inside a text,
  rotated and indented text, thick borders. Rows that Excel made higher stay so.
- **A number that does not fit prints as ####**, as it shows. On paper it was cut
  short and read as another number.
- **Alt+Enter begins a new line in a cell**, while typing in the cell or in the
  formula bar. The row grows with it. The bar shows every line of a text now;
  before, changing one letter there ran the lines together.
- **More of Excel's keys.** Ctrl+Shift+1 to 6 give a number format, Ctrl+Shift+`
  takes it off, Ctrl+Shift+7 draws a border around the selection, Ctrl+9 and
  Ctrl+Shift+9 hide and show rows, F4 does the last format, insert or delete
  again, Ctrl+H is find and replace, and Shift+F3 looks for a function. F5 and
  the keys for the zoom stay the browser's; the list of keys says so.
- **4-Mar-2026 is a day when you type it**, and 26:30 is 26 and a half hours.
  3/4/2026 is still text, because it is two days, but now dash says so, once, with
  a button for each. What you choose holds for what you type in that workbook on
  that computer; it is not in the file. Pasting reads days as before.
- **5 Marble 2026 is no day in March.** Only a whole name of a month and its short
  form (Mar, Sep, Sept) are read as one, typed, pasted, in formulas and in rules.
- **A number under a day format shows as that day**, as in Excel: 46000 is
  9-Dec-25, on screen, in print and in Excel. Formulas read it so already.
- **A new row of a dataset and what you type in it are one undo.** Escape, or a
  value the column refuses, leaves no empty row behind.
- **INDIRECT, OFFSET, RAND and RANDBETWEEN**, in the cells of a spreadsheet and in
  single cells of a dataset. Everybody sees the same random numbers, opening a file
  changes none, and each edit gives others; F9 gives others too. They are made from
  the workbook, so do not draw a prize with them.
- **Forty more of Excel's functions.** EXACT, CHAR, CODE, CLEAN, T, N, FIXED,
  ADDRESS; TRUNC, QUOTIENT, EVEN, ODD, CEILING.MATH, FLOOR.MATH, LOG, SIN, COS,
  TAN, RADIANS, DEGREES, FACT, COMBIN, PERMUT, GCD, LCM, SUMSQ; GEOMEAN, HARMEAN,
  FREQUENCY, SORTBY; ISNA, ISODD, ISEVEN, ISLOGICAL, ISNONTEXT, ISFORMULA, ISREF,
  TYPE, ERROR.TYPE and SHEET. They answer as Microsoft's pages say, and go to
  Excel and come back as formulas.
- **A new workbook contacts nobody until you share it.** Saving one used to be
  enough: opening the file again connected it to a live session. Inviting
  someone, sending a view-only copy or **Go live** turns sharing on, before the
  copy is written. Files you already have behave as they did.
- **"Save as new workbook…" leaves the live session.** The window stayed in the
  old workbook's session and sent it the new one's edits. The same goes for
  another file dropped onto a live window.
- **Going live in one window takes the workbook's other windows live too.** They
  are the same workbook, but the second one's edits were not passed on, and
  saving it wrote the file as not shared. Stop sharing is still for one window.
  A window you open later from the file as it was before is live too.
- **A workbook gets its keys when you first share it.** It had them from the
  moment it was made, so a copy you had given somebody before could have joined.
  Such a copy is a workbook of its own now. Save after sharing: until the file
  has the new keys, closing it asks first. If you forget, sharing the old file
  again in the same browser leads back to the same people.
- **Reset access counts for all of this browser.** Your other windows with the
  workbook switch off and say so, and so does an older file you open later.
- **Undone rows are whole.** If a colleague had changed a column's type, or deleted
  a column and undone that, the rows you brought back were empty in it.
- **Deleted text is no longer in the files.** A deleted row's text, or what a
  cell said before you typed over it, stayed inside every file dash wrote, a
  view-only copy for somebody else included. Undo still brings it back. A
  deleted sheet is in no file either, not in an invite, and is not sent to
  somebody who joins later. The same goes for deleted rows, columns and comments
  in a shared workbook. Whoever had the workbook open can still undo it. If
  somebody was typing there at that moment and nobody who has the text is still
  there, dash says which cells could not be brought back. Two places still hold
  such text for a while: a live session, until it next tidies up its edits, and your own
  file, for changes that have not been sent yet. When you delete a sheet of a
  shared workbook, dash says that people who already have it may still have it.
- **You can type in a column whose formula you took away.** Nothing was written
  there before, and in a shared workbook the others did not see it.
- **Changing a number column into a Link clears it for you as for everybody.**
  The numbers stayed in the window of the person who made the change.
- **A correction in a Link column that reads its own cell says so.** Making a
  spreadsheet of that dataset failed.
- **Many rows at once no longer hold up a shared workbook.** Ten thousand rows
  brought back by an undo took half a minute in the other windows, and twenty
  thousand rows put in at one place were sent as eighty megabytes.
- **Offline mode ends a live session in every open window at once,** and each comes back live by itself
  when you switch it off, with what you typed meanwhile.
- **Filter a list on a spreadsheet.** Ctrl+Shift+L (⌘⇧L on a Mac) puts a button in each header; so does the
  command palette. Pick values or a condition and press **Apply filter**. As in
  Excel and Google Sheets, the rows are hidden for everybody in the workbook, and
  `SUBTOTAL`, `AGGREGATE` and the status bar count what shows. Several columns can
  have a condition. Alt+↓ on a header opens its menu, and the whole menu works
  from the keyboard. Copy, Delete, fill and formatting leave filtered rows alone;
  a paste goes into the rows as they lie, and dash says how many cells do not
  show. Sorting orders the rows that show, and hidden ones stay where they are. A
  row does not come or go while you type: press **Apply again**. If somebody else
  filters while you work, dash says so, and where the text is that you had just
  written.
- **A table grows when you type below or beside it.** On a spreadsheet, what you
  type, paste or fill into the empty row right below a table becomes a row of it:
  calculated columns fill themselves, and `Sales[Amount]` follows. In the empty
  column beside it, it becomes a column; type a heading first and it is the
  column's name. One undo takes back both; **Keep it out of the table** makes it
  loose cells again. Tab in the last cell adds a row, above the totals too. If two
  people type there at the same moment, each gets a row or column. Below a row of
  totals nothing grows, as in Excel.
  A new column keeps what you type: a word in a yes/no column stays a word, an
  `n/a` among numbers leaves them numbers, and `$6.50` below `$5` shows its cents.
- **Type over a table's heading** on a spreadsheet to rename the column.
- **Number formats from Excel show what Excel shows:** thousands (`12.0k`), hours
  past a day (`36:00`), leading zeros, fractions, phone numbers, scientific and
  accounting. Some showed another number. They go back to Excel as they were.
- **Excel's own formats come in as they are.** Numbers in brackets for negatives no
  longer get a dollar sign, durations stay durations, and scientific numbers and
  fractions keep their look. A plain Excel date shows the way your language
  writes dates, and you can type and filter it that way. Hours past a day in a
  list are no longer cut to the time of day.
- **Names are not made "no":** a column of words can no longer be changed to Yes/No
  by accident, which turned every word into FALSE.
- **Columns make room for what you type.** A date with a time, or a long number, widens its column instead of showing
  `####`, unless its width was set. Undo takes back both.
- **The formula bar keeps what you typed.** Clicking another cell, a tab, a menu or Save enters it, where it was lost
  before. In a formula, a click puts in the cell. An unfinished formula no longer empties a dataset's column.
- **Two people adding a row at the same time get a row each.** The second one was written over the first.
- **Copy, cut and fill keep the look of a cell.** Its number format, bold, colours, borders and alignment go along, in and between
  spreadsheets and datasets. A date that was filled down showed as raw text.
- **Work begun from a template is never saved over the template.** Dropped on the window, it was, by itself; opened by a
  double click it was on the first Save, where an app or the browser extension does the saving. Now that Save asks for a
  file of its own. The same goes for "Save as new workbook", whose next Save could go into the old file.
- **Version history and "Undo restore" close when you drop another workbook.** Clicked after that, they put the workbook before
  into the new one's file.
- **Sheets hidden in Excel are hidden again when you export.** They came back shown, so whoever got the file saw
  what somebody had put out of sight. dash itself shows them, and says so when you import.
- **More of an Excel workbook survives the trip.** A duration goes out as 1:30:00, not as 5400 (unless a formula counts
  with it). A rule for whole numbers stays one. The print area and the rows that repeat on every page go both ways.
- **One copied cell fills everything you selected,** and a block fills a selection it fits into several times, as in Excel.
  Ctrl+Enter fills the selection in a table on a spreadsheet, too.
- **A table on a spreadsheet looks the same in Excel:** 12% is 12% and no longer 0.12, amounts have their cents, totals look as
  their column does.
- **Rules that refuse a value do so in Excel too.** They went out without the mark that makes Excel check them. A category
  column has a list to choose from there.
- **A protected Excel sheet stays protected,** with the cells that may be changed, and goes back so. A password is not kept.
- **What an Excel workbook has and dash does not is named on import:** macros, pivot tables, slicers, connections and
  pictures, with how many.
- **A table on a spreadsheet is a table in Excel too.** It went out as plain cells. It has its name, its headings with
  their filter buttons, its totals, and its calculated columns as formulas. Where Excel would not have it, or a formula
  would come to something else there, dash writes the values and says which.
- **Notes on the cells of a spreadsheet.** Shift+F2, or New note in the right-click menu. A red corner marks the cell;
  point at it, or go to it, to read the note. It is copied and cut with its cell, not with its values or its look alone.
  Notes come in from Excel and go back; a comment with answers comes in as a note, with who said what.
  Unlike in Excel, pasting a cell without a note leaves a note that is there.
  Unlike in Excel, a cell with a note pasted right below a table stays a cell and does not become a row of it.
- **A word you are just typing is not lost when you drop another workbook on the window.** In a cell, the formula bar or
  a note: dash asks first, as it does for other unsaved changes. If somebody protects the sheet meanwhile, dash tells you what
  you had typed.
- **Ctrl+S and Ctrl+P work while you type in a cell.** The text is entered, then the workbook is saved or printed, as in
  Excel. Before, nothing happened and nothing was said. A formula that is not finished stays open; the rest is saved.
- **The author of an Excel file comes along** into an empty workbook, and dash says so. One with an author or sheets of
  its own keeps what it has.
- **What an Excel file loses is a list you can weigh.** Different numbers or rules come first, then what is not carried over, then
  what is kept but changed. Before an export dash shows it if something would be lost, and asks; "What the last Excel import
  changed" is in the command palette.
- **A price less its net and its tax is 0** in the totals, also where the tax was worked out and not rounded.
- **Links on cells come in from Excel and go back.** Web and mail addresses open from the arrow in the cell, or with
  Ctrl and a click; the right-click menu removes one. Addresses in a dataset are links in the export.
- **A template you drop on the window stays a template.** What you typed was saved over it.
- **One damaged value no longer costs you the file.** A workbook with a value that is not what it should be,
  in a story, a chart or a dashboard for example, did not open or could not be saved. That value is left out now, dash
  says which, and the rest is here. The file itself stays as it is until you decide: Save offers a copy first, and
  nothing is saved over it by itself. A shared workbook with damage is only shown, so that no edit is lost.
- **Totals add up to the cent.** A long ledger that balances is 0 in the totals row, the status bar, a pivot, a metric and a
  chart, and no longer -3.08E-12 or "-0.00"; the order of the rows never changes a total.
- **A number without a format shows its digits:** 1234.567 and 0.256, no longer
  1234.57 and 0.26, up to eleven characters. In a narrow column it is rounded to
  what fits. Numbers with a format, and dates, show `####` when they do not fit,
  with the whole on hover, so that a cut number is never read as another one.
  Unlike in Excel, whole numbers up to 15 digits, such as article numbers, are
  always shown in full or as `####`, never as 9.78316E+12.
- **An open menu has the keys:** arrows, Enter, Escape and first letters. What you
  type no longer lands in a cell behind it.
- **Text that a sum leaves out is marked** when it reads as a number, in a column
  that began with a word. Changing the column's type then keeps the word.
- **`1 200,50` is a number** if your language writes numbers with a space between
  the thousands, such as French, Polish or Swedish.
- **Days from Excel keep their look,** also with words between their parts, such as
  2026年12月24日, and in Excel's own `24-Dec-26`.
- **Double-click opens a cell again,** on a spreadsheet and in a dataset; it did
  nothing. In an open cell, a click puts the cursor where you click.
- **Text under a table is no longer lost from sight.** Cells that a table lies
  over, because it grew while somebody else wrote there, are named until somebody
  puts them below it or leaves them there.
- **Sorting a spreadsheet's list moves its records.** What a colleague types
  while you sort lands in the record they typed it for, also when they were
  offline. If you both sort at the same moment, one order stands for everybody
  and dash tells whoever made the other. A sort of 10,000 rows sends 50 KB; it
  was over a megabyte. In a list with a formula that reads another row, such as a
  running total, a sort still writes the cells anew.
- **A filter goes to Excel and comes back.** The same rows are hidden, and lists,
  dates, comparisons, text conditions and the largest or smallest are conditions
  you can change. Others, such as above average or a colour, keep their rows
  hidden and are named after the import. A filtered worksheet opens as a
  spreadsheet, also where it would have been a dataset.
- **Numbers from Excel keep their thousands separator.** The formats `#,##0` and
  `#,##0.00` were dropped on import, and 1,200.00 showed as 1200. A time in
  Excel's own `h:mm` shows as 8:30 and no longer as 08:30:00.
- **A filtered Excel table opens filtered.** A worksheet with an Excel table came in
  as a dataset, with every row shown. If the table is filtered, or there is anything
  above, below or beside it, such as a total, the worksheet opens as a spreadsheet
  with every cell in its place, and the import says so. A total below a table used to
  become one of its rows.
- **In a view-only copy you can filter for yourself.** The rows and the totals
  follow on your screen, dash says "Filtered only for you", and the workbook is
  as it was. On a protected sheet people can filter if you tick **People may
  filter**.
- **An older dash shows every row of a filtered sheet and keeps the filter.** If the
  workbook was changed there, this version shows every row on opening and says so,
  to everybody who has it open.
- **An Excel workbook goes on calculating.** Formulas that read other sheets,
  defined names, Excel tables and array formulas arrived as fixed numbers. They
  are live now: change an input on one sheet and the summary on another follows.
  Every result is compared with the one Excel stored. Where dash comes to an
  error, or has no such function, Excel's value stays and the cell is marked.
  Where the result is a different one, the cell is marked with Excel's value, and
  the import says which cells and both numbers. Names, tables and array formulas
  go back to Excel, and so do the results, for programs that only show a file. A
  second import with the same sheet names gets names of its own.
- **Totals over whole columns are faster.** A hundred SUMIFS over the same 20,000
  rows read them once.
- **Formulas give Excel's answers.** Every function is checked against
  Microsoft's own examples. Results that change: MOD with a negative, `^` twice
  in a row, ROUND, ROUNDUP and ROUNDDOWN of negatives, FLOOR and CEILING with a
  multiple, `*` and `?` and `<>` in COUNTIF and its family, SUBSTITUTE with an
  occurrence, PROPER, IF and AND over an error, IRR with a guess, CORREL with
  gaps, XLOOKUP's match modes, and VLOOKUP and MATCH without their last
  argument, which now find the nearest value as Excel does.
- **Times add up.** `=SUM()` over times was 0. It is hours, shown as hours, and
  30 hours is 30:00 and not 6:00. Dates count in COUNT, MAX and AVERAGE.
- **A dataset cell you correct is the one that counts.** Calculated columns, the
  totals, sorting, pivots, stories, CSV and print used the number you had
  replaced.
- **Typing is never cut short.** The sheet redrawing under an open cell ended the
  entry after a letter or two: in a column or row the window cuts off, when a
  colleague edited, when the window changed size. The cell stays open now, with
  the caret where it was. If somebody deletes the row, your words stay until you
  let them go.
- **Two spaces are two spaces.** The second was stored as a no-break space, which
  TRIM, COUNTIF and lookups do not match. Spaces at the start or end of a text in
  a spreadsheet are kept too, as in Excel.
- **Typing a value over a calculated cell changes that cell.** It replaced the
  formula of the whole column, without the first key. The cell gets a mark;
  Delete calculates it again. `=` opens the column's formula.
- **TRUE and FALSE are shown as words.** FALSE looked like an empty cell.
- **A value typed over an imported Excel formula goes back to Excel.** The old
  formula was exported in its place.
- **Charts straight from a spreadsheet's cells.** Select cells, or one cell in a
  block, and press Chart: the chart sits on the sheet, beside the numbers. The
  panel says which row and column it took for names, and you can change that,
  type another range, or switch rows and columns. It follows the cells, and says
  so when they are deleted. Move and size it with the mouse, a finger or the
  arrow keys; Ctrl+Alt+5 goes to it. Several per sheet, in print and in view-only
  copies too. Charts in an Excel file come in, and yours go out as real Excel
  charts; what dash draws differently (stacked, sideways and 3D bars) is said.
- **The labels of a chart's axes are never cut off**, however long the amounts,
  on screen and on paper. The `£` of £300,000 was.
- **An empty cell is a gap in a line chart**, not a drop to zero, and scatter
  charts draw their points, dates included. Both were wrong for datasets and in
  stories too.
- **Work restored after a crash reaches everyone.** In a shared workbook,
  Restore showed it on your screen only, over what others had done since, and
  the file could lose it again. Now only your changes are put back. A cell
  somebody changed since keeps their value, and the bar tells you which and what
  you had. If the file was saved by somebody else in between, it is left alone
  and you can open your version as a separate workbook. In any workbook, Restore
  now keeps what you typed since opening it.
- **Copies of a shared workbook edited apart come together.** Two people who
  edited saved copies and went live later each kept their own version for good.
  The file of a shared workbook now holds what is needed to combine them: which
  edits it has, and those nobody else has yet. That can include text that was
  deleted. A workbook you have not shared, one you stopped sharing, and a
  view-only copy hold none of it.
- **A column or tab put between two that were added at one spot stays there for
  everyone.** The others saw it after both.
- **Bringing back a deleted tab gives everyone the same tab**, with everything
  that others typed, added or changed in it before they heard that it was deleted.
- **A large edit reaches everyone, and so does the next one.** A paste or an
  imported sheet over about 1.4 MB went to nobody, and nothing that person did
  afterwards arrived either, with no message. It now goes in parts. An edit over
  40 MB still cannot, and says so; what follows it does arrive.
- **Imports, pivot fields, charts, dashboards and the workbook's properties
  reach the others live.** They
  changed only the copy they were made in. Two people changing one pivot, or
  the dashboards, at the same moment: the last one wins. An import can now be
  undone.
- **Undo is safe in a live workbook.** It never takes away what somebody else
  wrote. If a colleague has typed over your cell since, or deleted or replaced what
  the step was about, nothing is undone and dash says so. Of a thousand cells you
  pasted, the one they changed stays, the others go back, and you are told how
  many stayed. The next Undo goes on with your step before that. What they did beside it stays: you typed, they coloured the cell,
  and undo takes back your text and leaves their colour.
- **A deleted row, column or tab comes back to its place** when you undo, between
  the rows it stood between, whoever has put rows in or taken some out since. A
  column comes back with each value in its own row, and a tab that you moved goes
  back although somebody has added another.
- **A new name changes no number.** Give a tab, a dataset or a column another
  name, one that is taken too ("Budget (2)", "Amount2"), or let two change names:
  every formula, defined name, rule and conditional format goes along, in every
  open copy, also one that a colleague is typing at that moment. Renaming a
  dataset or a column used to leave `#REF!`, `#NAME?` or, when names changed
  places, the other column's total. A dataset with a name of two words can be used
  in formulas: `='Q3 deals'[Amount]`.
- **What you type in a dataset is never lost without a word.** If a colleague deletes
  the row, the column or the dataset at that moment, or makes a spreadsheet of it,
  dash tells you what it was, and it is there again when they undo that. So are the
  rows and columns you put in meanwhile, a new name and a new formula. Only when a
  colleague changes the type of the column at that moment is it gone: you are told
  what it was, to type it again.
- **A double click on a tab renames that tab.** The tabs move a little when another
  one opens, so the second click could fall on the next tab, and the name you typed
  went over the first cell of that sheet. A right click or a drag right after the
  first click is for the tab you pressed as well.
- **Typing the name of a column goes on while a colleague works.** The heading was
  closed in the middle of the word, with half a name that nobody else got, and the
  rest went into a cell.
- **A filter reads the same column after two have changed names.** So does a query.
- **One bad cell from somebody else no longer stops the page,** and a file that has
  one opens again.
- **Changing a column's type converts its values for everybody.** The others
  kept the old values under the new type.
- **The automatic save writes a change of sharing or keys** when nothing else
  was edited.
- **Every workbook opens.** One whose first tab was a pivot did not open at
  all, nor one with no sheets or with a kind of sheet this build does not know
  in front. A workbook with nothing dash can draw gets a blank sheet and says
  so; everything else in it is kept. A workbook of spreadsheets only can be
  dropped in and restored from Version history.
- **The Excel export says what it leaves behind.** Grouped rows and columns, and
  protection, are named for each sheet that has them.
- **Comments are threads, like Sheets and Excel 365.** Reply, edit or delete
  your own comment or reply ("(edited)" shows, and the file records when),
  resolve (it says who resolved it) and reopen. **Ctrl+Alt+M** (Sheets) and
  **Shift+F2** (Excel) comment on the selected cell, or open its thread if it
  has one; Escape closes it. Type **@** to mention a name this workbook knows
  — a comment author or someone live in the session — picked from a list and
  shown as a chip (there are no accounts, so nobody is notified). The 💬 pill
  opens a **Comments panel** listing every thread in the workbook, filtered
  by Open / Resolved / All, by sheet, and to the ones that mention you; a row
  jumps to its cell, on its sheet. New fields (`edited`, `resolvedBy`,
  `resolvedAt`, `mentions`) are optional and older builds keep them.
- **A reply and a Resolve made at the same moment both survive.** Under live
  collaboration a thread now merges per part — its text, its resolution and
  each reply separately — instead of the whole sheet's comments being one
  value where the last writer won. Undo follows the same rule: it takes back
  your own change and leaves a reply someone made since, or a thread someone
  deleted, as it is.
- **Live sessions need the same sync version on both sides.** It is now 3. This
  build and an earlier one ignore each other in a shared room instead of
  drifting apart; files from an earlier build open with everything in them and
  join the room as a new copy.
- **Custom number formats speak Excel's whole code language.** Number format ▸
  Custom… takes any Excel format code and the cell shows exactly what Excel
  shows: up to four sections (positive;negative;zero;text), `[Red]`/`[Blue]`/
  `[Color10]` colours, `[>=1000]` conditions, `0 # ?` placeholders, thousands
  grouping and scaling (`0.0,,"M"` prints 1.2M), percent, `0.00E+00`,
  fractions (`# ?/?`, `# ??/16`), literal text, `_)` spacing, `@`, and dates
  and times down to `[h]:mm` elapsed hours and `ss.000`. The sample under the
  Pattern field previews as the code is typed, in its colour, with example
  codes to pick from. TEXT() uses the same engine, so it now matches Excel
  for negatives (`-$1,234.50`, not `$-1,234.50`), rounding (1.005 is 1.01)
  and every case above; a column imported from .xlsx keeps its code and now
  displays it rather than an approximation. Separators and month names stay
  the reader's own. No format change: the code is the `format` string dash
  already stores, so an older dash keeps it intact.

- **An Excel file opens as a spreadsheet.** Import Excel (and dropping a
  .xlsx) used to turn every worksheet into a dataset, so a model lost its
  layout: the title in A1 became a column name and the `=SUM` under the
  figures became a data row. Now a worksheet that is not one clean table
  arrives as a spreadsheet with every cell where Excel had it: formulas live
  in place (Excel's last value and the formula text are kept where dash has
  no equivalent function yet), number, date and time formats, bold, italic,
  underline, colours, fills, borders, alignment and wrap, column widths, row
  heights, the frozen pane and data validation on its own range. A clean
  table (a header over rows of one type each, no formulas) and every Excel
  table still arrive as datasets, and so does a sheet over 200,000 filled
  cells. Export to .xlsx now writes spreadsheets too, with their formulas,
  formats, widths and heights, so the file goes back to Excel intact.
  Array formulas (Ctrl+Shift+Enter blocks and Excel 365 spills) keep Excel's
  results and go back out as array formulas; a spreadsheet formula that
  points into a dataset is written one row down, past the header Excel gets;
  editing or clearing a cell whose formula dash could not run means the edit
  is what goes back to Excel, not the old formula.
- **Dates with a time keep the time.** A date-and-time cell in Excel's
  built-in `m/d/yyyy h:mm` format came in as the date alone.
- **Export respells references to datasets and renamed sheets.** A dataset
  formula pointing at another dataset (`=Other!B1`) was written a row short,
  and a sheet renamed for Excel's 31-character limit left its references
  pointing at the old name.
- **Accounting-formatted numbers import as numbers.** The `@` in the text
  section of Excel's accounting format (`…;_(@_)`) was read as "this column is
  text".

- **Merged cells on a spreadsheet.** Select a range and choose Merge & centre,
  Merge across, Merge cells or Unmerge cells in the cell panel (or
  `bento.merge(mode, "B2:D3")` / `bento.unmerge()` from a script). A merge
  paints as one cell spanning its rectangle with the top-left cell's value and
  format, still paints when its first column is scrolled off, and selects as
  one: a click anywhere in it selects all of it, the arrow keys step over it,
  and typing edits the top-left cell. As in Excel, merging keeps the upper-left
  value and asks before it discards the others (one undo puts them back), a
  formula reads a covered cell as empty, and fill or paste that would split a
  merge is refused with Excel's message. Tab and Enter inside a selected range
  treat a merge as one stop and wrap past it; an array formula that would
  spill into a merged cell shows #SPILL!, as in Excel; and Merge refuses a
  ⌘-click multiple selection ("This action won't work on multiple
  selections.") rather than merging the box around it, while Unmerge acts on
  each selected range only. Merges sync between collaborators (two people
  merging on one sheet at the same moment keep one person's merges — see
  docs/DECISIONS.md). Stored as an optional `merges` list on the sheet; older
  builds keep it when they save. Not yet in .xlsx: a workbook still imports
  as datasets and exports datasets only, so merges wait for the
  spreadsheet-kind .xlsx path (the `<mergeCells>` reader and writer are ready
  for it).

- **Gallery and form views.** **＋ New view ▸ Gallery** lays a table's rows
  out as cards that fill the width (**Card size**: small, medium, large), each
  titled by the record's primary field with the fields **Customize cards**
  leaves shown, and a **Cover** image taken from a column naming one of the
  document's own images (never fetched from the web). A card opens the whole
  record beside the cards, with **Open in grid** to edit it there.
  **＋ New view ▸ Form** is a form over the table's fields: **Edit form** sets
  its title, description, which fields it asks for and in what order, which
  are required, and each field's help text; **Preview** fills it in. **Submit**
  adds one row — one undo step, one collaborator op — typed exactly as a cell
  would be (`£1,500` is 1500, `40%` is 0.4), refusing an empty required field
  or a value a column rule rejects with the grid's own words, every field at
  once; the form then clears, whether Submit was clicked or Enter pressed in
  a field. In **Edit form** a click straight after typing (Required, ↑ ↓, ✕)
  takes on the first click and keeps the text typed. Typing in a form survives a collaborator's edit
  landing mid-word. Both are saved on the view as new optional fields, so an
  older build keeps them. Forms filled in by people without edit access are
  still to come.
- **Views on a table: saved grid views, kanban and calendar.** A bar above a
  table shows "All rows" and every saved view as chips; **＋ New view** makes
  a grid, kanban or calendar view, and a view's ▾ renames or deletes it. A
  saved grid view keeps its filter, sort and hidden fields (**Hide fields**),
  so switching away and back — or to another sheet and back — puts them back,
  and a filter or sort changed while it is up is saved into it (one undo
  step). A kanban stacks the rows by a category column (an enum, a column with
  a list validation such as the starter's Stage, or any text column, chosen
  under **Stack by**), with a lane per declared value even when empty; drag a
  card to another lane, or press Alt+←/→ on it, and that one cell is written —
  one undo step, one collaborator op. **＋ Add a card** adds a row already in
  its lane. A calendar lays the rows out on a month by a date column; drag one
  to another day to move it, time of day kept. Views are part of the file and
  sync; which view is on screen is each reader's own and never an edit. Older
  builds open the file as before and keep the views untouched.

- **Linked records, lookups and rollups — with a UI.** A table column's type
  chip now has a *Field kind* section: Link to another record, Lookup, Rollup,
  Multiple select, URL, Email, Phone number, Rating and Duration (and back to a
  plain field). A link shows its records as chips; F2, Enter, typing or a click
  on the chips opens a searchable picker where each tick is one undo step. The
  linked table gets a backlinks column that is derived, never stored — editing
  it writes the owning link. Lookups and rollups (sum, average, min, max,
  count, count values, join, all/any true) recompute when the linked values
  change. Multiple select shows coloured chips from a fixed palette; Rating is
  stars you click (click the lit top star to clear); URL, email and phone are
  links only for http(s), mailto and tel — a `javascript:` URL stays text;
  Duration shows h:mm:ss and reads 1:30, 90 (minutes) or 1h 30m. Older builds
  open such files as their base type (text or number) and save them back
  unchanged. Builds on the data model from #811.
  Copying a link cell copies its records' names, and pasting names (or
  typing them in the formula bar) links the matching records; Delete clears
  the links; a paste over a backlinks cell edits the owning rows. A lookup or
  rollup refuses typed and pasted values with a message, a formula column can
  read a lookup, rollup or link the way the cell shows it (as can charts and
  pivots of another sheet), and the type menu of a field-kind column offers
  only kinds, so a link can no longer be turned into a Number by mistake.
  Derived values are computed once per edit, not on every scroll.

- **A row opens as a record card.** On a dataset, press Space on a selected
  row (or click the ⤢ that appears in the hovered row's gutter) and the
  properties panel shows that record as a form, as Airtable's expanded record
  does: every field labelled, with an editor for its type — numbers through the
  column's format, a date picker, a checkbox, a choice list for a Category or
  a validation list — hidden columns included and marked, and computed columns
  read-only with their formula shown. Edits go through exactly the grid's
  entry rules (the same reading of `£1,200` and `15%`, the same refusal from a
  reject rule) and each one is one undo. The record's comments are listed with
  a box to add one. ↑/↓ or J/K step to the previous or next record in the
  current sort and filter, and Escape closes the card, discarding an unsaved
  draft as the grid's Escape does, and puts you back on the row. A date field
  saves when you leave it or press Enter, so typing a year is one edit and one
  undo, not one per digit. A cell with its own formula shows its source in the
  field and the grid's result beside it.

- **＋ adds a grid.** One click on ＋ beside the sheet tabs now adds a
  spreadsheet named SheetN and puts the cursor on A1, ready to type — as in
  Excel and Google Sheets. Shift+F11 does the same (not while typing in a
  field or with a dialog open). It used to open a chooser
  whose plain choice was a dataset; that chooser now sits on the ▾ beside ＋
  (or a right-click on ＋), offering "New spreadsheet" and "New table
  (dataset)". Existing datasets are unchanged.

- **A command palette: ⌘K (Ctrl+K), or ⇧⌘P.** Type a few letters of what you
  want — "freeze", "pivot", "insert sheet", "pdf", "version" — and Enter runs
  it. Nearly forty commands: new dataset or spreadsheet, formula column, chart,
  pivot, dashboard, story, comment, find, fill down, paste special, split into
  columns, sort, sort and filter, freeze and unfreeze, conditional formatting,
  validation, next and previous sheet, CSV and Excel in and out, print, share,
  go live, version history, start from scratch, About, Settings and the
  shortcut card. Each one runs exactly what its menu item or key runs, shows
  its shortcut, and is greyed with the menu's own reason where it cannot run
  (Chart on a spreadsheet says why). It finds a command by its name in your
  language and by its English name and the words Excel and Sheets use; the
  ones you used last come first. Escape closes it and puts you back in the
  grid. The shortcut card lists it. Pressed while a cell is being edited, it
  commits the cell first (an entry the cell refuses keeps its editor, and the
  palette stays shut); Go live is offered only when the Share menu offers it.

- **See who is where, and follow them.** In a live session each
  collaborator's selection is outlined over the cells in their colour, with
  their cursor ringed and their name on a flag; the sheet tabs carry a dot
  for each person on that sheet; and an avatar strip beside Share follows a
  person on click — their sheet and their cell, tracked as they move, until
  you click, type or scroll. Clicking or tabbing to an avatar works while
  that person is moving: the strip is updated in place, not rebuilt with
  every update they send. On a dataset the cursor follows the RECORD, so a
  collaborator sorted differently from you still points at the right row.
  Presence never enters the file, travels end-to-end encrypted with the rest
  of the session, and everything a peer sends is checked before it is drawn.
  "Joined" and "left" are no longer said every time a background tab's
  heartbeat runs late.

- **Adding, deleting and reordering sheets now converges under collaboration.**
  A sheet added by one collaborator used to appear FIRST in everyone else's
  tab strip; a deleted sheet (or one removed by undo or Convert to range)
  stayed on the other copies and came back to everyone on the next exchange;
  and dragging a tab to a new place did not reach anyone. Each of these now
  travels as a small sheet insert / delete / move op (the ones every current
  collaborator already understands — no sync version change), so every copy
  shows the same tabs in the same order. A delete wins over an edit made
  inside that sheet at the same time; undoing the delete brings the sheet
  back with that edit. Several
  sheets added or removed in one step (undoing a multi-sheet delete, Start
  from scratch and its undo) keep their order on every copy too.
- Deleting the sheet on screen together with its neighbour in one step no
  longer stops with "grid needs a table sheet": the view moves past both.

- **Excel's keys do what an Excel user's hands expect.** ⌘R (ctrl+R) fills
  right; ⌘D and ⌘R on a single cell copy the cell above / to the left; ⌘Enter
  while typing puts the entry into every selected cell (a formula relative to
  each) as one undo; ⌘; and ⌘⇧; enter today's date and the time as static
  values; Alt+= proposes =SUM over the numbers above, or to the left; ⌘`
  shows formulas in their cells (view only, never saved); ⌘1 opens the Cell
  panel; ⇧F2 comments on a dataset cell; ⌘End goes to the last used cell
  rather than the empty rows past it; and F2 puts the caret at the end, so
  typing appends instead of replacing. ⌘↓ from an empty cell now stops on the
  FIRST cell of the next block, as Excel does (it ran to the block's end).
- **The fill handle continues Excel's lists.** Mon → Tue, January → February,
  Jan → Feb, and quarters wrap Q4 → Q1 (they ran on to Q5), in the seed's
  own capitals. Ctrl-drag (⌥ on a Mac) is Excel's inverse fill — a single
  number counts up, a series is copied — and double-clicking the handle fills
  down as far as the neighbouring column goes, stopping before any cell that
  already holds something.
- **On a dataset, these keys address the file's cells, not the screen's.**
  ⌘R and ⌘Enter move a formula's references by the file's columns, hidden
  ones included, as paste does; Alt+= names the file's rows and columns, and
  on a sorted or filtered view whose numbers are not one run of the file it
  proposes an empty =SUM() rather than a range over other cells.

- **Conditional formatting has Excel's icon sets and the rules people miss.**
  Icon sets (3 arrows, 3 traffic lights, 3 symbols, 4 ratings, 5 quarters,
  5 ratings) with Excel's default 33/67 (25/50/75, 20/40/60/80) percent
  cut-offs, editable as percent, percentile or number, plus Reverse and Show
  Icon Only; top/bottom N **percent** (Excel's INT(count × N%), at least one);
  above/below average (or equal); unique values; and "a date occurring"
  (yesterday, today, tomorrow, last 7 days, last/this/next week, last/this/next
  month; weeks run Sunday to Saturday). Any highlight rule can say **Stop if
  true**: where it matches, the rules above it do not paint. Icons are drawn
  from a fixed built-in set with createElementNS. The five new rule kinds are
  additive — an older build paints nothing for them and keeps them.
- **Conditional formatting travels in .xlsx, both ways.** Export writes
  `<conditionalFormatting>` with its `<dxfs>` (cell value, text contains/begins/
  ends, blanks, top/bottom N and N%, above/below average, duplicate/unique,
  dates occurring, icon sets, colour scales, data bars), with Excel's priority
  order and Stop If True; import reads the same back onto columns, including
  Excel's whole-column ranges (`A:A`, `$B:$B`, `1:1048576`). **Formula rules
  cross too**: Excel's `=$B2>100`, written for the range's top-left cell, comes
  in as `[Amount] > 100` (same-row references by column name, relative columns
  shifted per column, a fixed whole-data range as the column inside SUM/AVERAGE/
  MIN/MAX/COUNT/MEDIAN, `^` grouped as Excel groups it), and goes back out the
  same way. On a **date column** a comparison with a date crosses as Excel's
  serial and comes home as the date. What cannot be carried — formulas outside
  that subset, a ranking or text rule on dates (Excel ranks the serials; dash
  ranks numbers), a ranking rule over several columns, a std-dev band, theme
  colours, a range no reader can place — is counted and named in the import or
  export notice, never guessed and never dropped in silence.
- **A formula rule can read the sheet's other columns in the grid and in
  print.** `value > [Target]` was documented in the rule panel but the grid
  never bound `[Target]`, so the rule matched nothing.

- **Goal Seek: Data ▸ Goal Seek…** on a spreadsheet, as in Excel's What-If
  Analysis. Set cell (the selected cell is offered), To value, By changing
  cell; it finds the number that makes the formula reach the target, starting
  from what the cell holds (x² = 49 from 1 is 7, from -1 is -7), with Excel's
  defaults of 100 iterations and 0.001. The status card says "Goal Seeking
  with Cell B1 found a solution" (or "may not have found a solution") with the
  target and current value; OK keeps the answer as one edit that one Undo
  takes back, Cancel writes nothing. It refuses as Excel does — "Cell must
  contain a formula.", "Cell must contain a value." — and nothing is written,
  or sent to a collaborator, while it searches.
  To value is read the way a typed cell is, in your own decimal separator
  (`0,5` is a half in German; `50%` is 0.5). Each try recomputes only the
  formulas the Set cell actually reads, so a large workbook stays responsive:
  a sheet with 20,000 unrelated formulas used to lock the page for over a
  minute on a search with no answer, and now takes under two seconds.

- **A data story presents on two screens, like a slides deck.** Each story
  step has speaker notes, edited in the story panel under its caption.
  **Presenter view** turns this window into the presenter's screen — the
  current step, a preview of the next one, the notes, an elapsed timer (click
  to reset) and "Step 2 of 5" — and opens the story itself in a second window
  for the projector; double-click that window for full screen. It works from
  a file opened off disk, with no network. The notes never reach the audience
  window. Keys match slides in both windows and in the single-screen show:
  → Space PageDown forward, ← PageUp back (what presentation clickers send),
  Home/End, B black screen, W white screen, M reduced motion, Esc to finish.
  Reduced motion is honoured on both screens. Older builds keep the notes
  when they re-save the file.
- **While a story is on screen, the keyboard belongs to the show.** A key the
  show does not use — Delete, typing, Enter, Ctrl+Z, a paste — used to fall
  through to the grid behind it and could edit the workbook mid-presentation.
  Now it goes nowhere, and Tab stays inside the show.

- **Area, Donut and Combo charts, with a secondary axis.** The chart editor's
  Type now offers Area (a line filled to the axis), Donut (a pie with Excel's
  75% hole) and Combo (pick Bar or Line per series; Excel's default — the first
  series columns, the rest lines). A combo series can go on a secondary axis,
  drawn on the right in its own format, so £ and % share a chart without the
  percentages flattening to nothing. An area, like a line, is refused over
  categories with no order until you say "Draw a line anyway". Undoable like
  every chart edit. Stored as a `variant` beside the chart's existing `kind`
  (area → line, donut → pie, combo → bar), so an earlier build still draws the
  chart, losing only the fill, the hole or the lines; a kind from a later build
  is kept and drawn as columns.

- **Page setup, as in Excel, saved with the sheet.** Print ▸ Page setup… sets
  orientation, paper (Letter, A4, Legal, A3), margins and scaling — a custom
  %, fit all columns on one page, fit all rows on one page, or fit the sheet
  on one page — plus gridlines, row and column headings, centring on the page
  and a header and footer with page numbers ("Page 3 of 12", the sheet name,
  the workbook name, the date). On a spreadsheet sheet it also sets a **print
  area** (typed, or taken from the selection) and **rows to repeat at top**,
  which print again at the top of every page. Each choice can be left to the
  Print dialog instead. The setup is a new optional `pageSetup` field on the
  sheet (older builds keep it untouched), syncs to collaborators as one value,
  is one undo step, and goes to and from Excel's `pageSetup`, `printOptions`,
  `pageMargins` and `headerFooter` on exported and imported datasets.
  Page numbers print through CSS `@page` margin boxes, which Chromium-based
  browsers draw; elsewhere the page prints without them.
  Deferred: exact margins in inches (Excel's are mapped onto narrow, normal
  and wide), print area and title rows on dataset sheets, page break preview,
  and Print_Area / Print_Titles in xlsx for spreadsheet sheets until dash
  exports those sheets to Excel.
  An Excel "fit to W pages wide by H tall" the presets cannot say (2 by 3,
  say) shows in the dialog as its own choice and is kept on OK, never
  rewritten to one page; and fitting to one page wide no longer drops the
  last column onto a second page when the fitted width rounds a hair over
  the paper's.

- **Flash Fill (⌘E / ctrl+E, and Data ▸ Flash Fill).** Type "John" beside
  "John Smith" and press the key: the rest of the column fills with first
  names. One or two examples are enough for last names, initials (J.S.), the
  user part of an email, "Smith, John", first + last from two columns, the
  digits of "Order #12345", an area code, or capitalising. It works on a
  spreadsheet (the block around the active cell, columns on either side as
  sources) and on a dataset (the whole column, from the other columns). It is
  one undo, never writes over a cell that already holds something, says how
  many cells it changed, and when no pattern explains every example it says
  "Flash Fill didn’t find a pattern" instead of guessing.
  A constant word keeps its letters even when one of them begins a source
  word: "Smith (Sales)" fills "Jones (Sales)", and "Mr. Smith" beside
  "Mark Smith" fills "Mr. Lovelace", not "Jones (Jalej)" or "Ar. Lovelace".

- **Named ranges, the Excel way: a Name Box, a Name Manager and Create from
  selection.** The box left of the formula bar is a field now. Type `J2` or
  `Sheet2!B2:C4` and Enter to go there; type a defined name to select what it
  names, on whichever sheet it lives; select a range and type a new name to
  define it (`Sales` → `Scratch!$J$2:$K$4`). While you drag it reads `3R x 2C`,
  and a selection that is exactly a named range shows the name. Its ▾ lists the
  names and opens the **Name Manager** (Ctrl+F3: filter, edit name / refers to /
  comment, delete) and **Create from selection** (Ctrl+Shift+F3: top row, left
  column, bottom row, right column). Renaming a name rewrites every formula that
  uses it in one undo step; deleting one leaves them reading `#NAME?`, as Excel
  does. Names follow Excel's rules — no `A1`- or `R1C1`-shaped names, 255
  characters, case-insensitive uniqueness — and say why when refused. Defined
  names now sync per name between collaborators, so two people naming two
  ranges at once both keep theirs; two people typing the same name in
  different case end up with one name, the same on every copy. `TRUE`,
  `FALSE` and names containing a word the sync layer cannot carry
  (`x.constructor`) are refused, and a rename that would make a dataset's
  formula read one of its columns instead of the name is refused rather than
  changing the answer.

- **Pivot tables show values as a share, a difference, a running total or a
  rank.** Each value in the field editor has Excel's "Show values as": % of
  grand total, % of column total, % of row total, % of parent row total,
  difference from previous, % difference from previous, running total in and
  rank largest to smallest, with a base field where the mode walks one. Blank
  groups stay blank; a zero denominator is #DIV/0! and a missing base item
  #NULL!, as in Excel.
- **Pivot date fields group by years, quarters, months and days.** Tick the
  levels on a date field in Rows or Columns and it becomes Years › Qtr1..Qtr4
  (or months, in your language's short names), in time order whatever order
  the rows are in. Text that is not a date is reported, not guessed.
- **Sort a pivot row field by its values, and keep only the top N.** Largest
  first, smallest first, or data order; Top N keeps ties at the cut, and the
  totals are of the items shown. All of these are new optional fields on the
  pivot: an older dash opens the file and shows the plain pivot.
- **Show a pivot value plain and as a percentage side by side.** ⧉ on a value
  adds it again with another calculation (Sum of Revenue next to Sum of
  Revenue as % of grand total), and the header names which is which. A sort
  or Top N follows the value it ranks by — changing Sum to Max keeps it,
  removing the value clears it — and a menu picks which value it ranks by.

- **Checkboxes and dropdown chips in cells.** Insert ▸ Checkbox (toolbar, or
  the Checkbox switch in the panel's Validation section) turns the selected
  spreadsheet cells into checkboxes; pressed again it turns them back. The
  value is the boolean — blanks become FALSE, existing values are kept — so
  `=COUNTIF(B2:B20,TRUE)` counts the ticks. Click a box or press Space to
  toggle (a mixed selection ticks all; all ticked unticks all), one undo step
  each; Delete unticks a box (it stays a checkbox holding FALSE, as in
  Sheets, so `=COUNTIF(…,FALSE)` counts every empty box); a formula's box is
  read-only, and so is a dataset tick set by a per-cell formula. A dataset's Yes/No column draws the
  same checkbox and toggles the same way. A list-validated value now draws as
  a coloured chip (a fixed palette by option position), and the ▾ picker has
  a search field: Alt+↓ opens it, typing filters, ↑/↓ and Enter pick, Escape
  cancels. Stored as an optional `check: true` on the cell — older builds
  show the boolean and keep the field.

- **Cell history and Show changes.** "Show edit history" in a spreadsheet
  cell's properties (or ⌘⌥⇧H / Ctrl+Alt+Shift+H) lists the values the cell
  held before, newest first, each with the time a kept version recorded it
  and shown exactly as the formula bar shows it (`50%`, `$300.50`, a typed
  date — never the stored 0.5 or a spurious apostrophe), and — in a live session — who last wrote it: you, or the name a collaborator
  is announcing now. Version history gains "Show changes" beside each version:
  every cell whose value, formula or entered form differs from it (retyping
  5 as 500% counts; adding decimals does not) is ringed on the grid,
  with a count and a Hide button. Both read the version timeline this browser
  already keeps (about one per two minutes of editing) and the sync session's
  own registers: nothing new is written to the file, to the browser or online,
  and a password-protected workbook, which keeps no versions, says so.

- **Protect sheets and ranges against accidental edits.** In the properties
  panel's new Protection section: untick **Locked** on the cells people should
  still fill in (every cell starts locked, as in Excel), then set **Protect
  sheet** to *Block edits* (Excel's Protect Sheet: typing, paste, fill,
  Delete, cut, sort, insert and formatting on a locked cell are refused with
  Excel's message) or *Show a warning* (Google Sheets' warning mode: "You are
  trying to edit a protected cell", with **Edit anyway**). **Protect range…**
  fences an A1 range or a defined name with a description, in either mode,
  on an unprotected sheet. A protected sheet wears a lock on its tab, and
  **Show protected ranges** hatches every fenced cell. It is a guard against
  mistakes and says so: there is no password (Excel's is not security
  either), anyone who can edit the workbook can turn it off, builds before
  this one ignore it (and edit freely), and a collaborator's edit is never
  blocked on arrival. Format: `protect` and `protectedRanges` on the sheet,
  `unlocked: true` on a cell — all optional, all round-tripped by older
  builds.
  Inserting or deleting rows and columns on an unprotected dataset still
  updates the formulas on a protected sheet that read it, as Excel does; a
  row or column shift that would move a protected range's cells is refused.

- **A chart in a cell: `=SPARKLINE(data, [options])`.** Google Sheets'
  function, with its options: `charttype` line (default), column, winloss or
  bar; `color`, `negcolor`, `highcolor`, `lowcolor`, `firstcolor`,
  `lastcolor`, `color1`/`color2` (bar), `axis`/`axiscolor`, `linewidth`,
  `ymin`/`ymax`, `max` (bar), `empty` ("zero"/"ignore"), `nan`
  ("convert"/"ignore") and `rtl`. Options are written as Sheets writes them —
  `{"charttype","column";"color","red"}` — or as a two-column range of names
  and values. The cell's value is blank, so a formula reading it, a CSV and a
  copy see an empty cell. The drawing follows the theme until a colour is
  given, and a colour that is not a colour (a `url()`, a quote) is ignored.
  It draws on spreadsheet sheets; nested inside another function (`IF(…,
  SPARKLINE(…))`) it is blank. Excel has no SPARKLINE: an xlsx export keeps
  the formula text, with no value, and says so.
- **Array constants: `={1,2;3,4}`.** Excel's constant syntax — `,` between
  columns, `;` between rows, constants only — spills on a spreadsheet and
  can be handed to a function: `=SUM({1,2,3})` is 6. A one-value constant is
  a plain value, so a formula written `x*{2}` still means `x*2`. In a cell,
  two arrays of different shapes pair as in Excel: `={1,2}+{1;2}` is the 2×2
  {2,3;3,4}, and a position past the end of the shorter one is #N/A. In a
  table column, which holds one value per row, a constant of more than one
  value is #VALUE! with a reason. A sparkline over a very long range (200,000
  values) draws instead of stopping the grid.

- **Formulas help you while you type them, in the cell and the formula
  bar.** Typing `=SU` drops a list of matching functions under the editor
  (names that start with what you typed first, with their arguments); ↑/↓
  walk it, Tab or Enter writes `SUM(`, a click on a row does the same, and
  Escape closes the list without leaving the edit. When only part of a name
  matches (`=Total` → SUBTOTAL) nothing is pre-selected, so Enter still
  commits what you typed. Inside a function's brackets a tooltip shows its
  signature with the argument you are on in bold — commas in strings, nested
  calls and `{arrays}` do not count — and F4 cycles the reference at the
  caret `A1` → `$A$1` → `A$1` → `$A1` → `A1`, both ends of a range and
  sheet-qualified references included, as in Excel. Clicking a cell or
  using the arrow keys to put its address in the formula works exactly as
  before: only typing opens the list, so pointing at `G10` (which is inside
  `LOG10`) never pops it up over the reference. Nothing in the file
  changes. (`scripts/test-dash-fnhint.ts`, `scripts/test-dash-fnassist-browser.mjs`)

- **Ask the workbook in SQL, and keep the answer live.** Data ▸ SQL query…
  opens a query editor: type `SELECT Region, SUM(Value) AS Total FROM
  Pipeline GROUP BY Region`, press ⌘/Ctrl+Enter and the first 50 rows appear
  with each column's type. Sheet and column names complete as you type (or
  on Ctrl+Space), and a mistake is shown where it is — line, column and a
  caret under it; click it to put the cursor there. **Create table** turns
  the answer into a new sheet that recomputes from its source: change a deal
  in Pipeline and the total on the query sheet follows. It is one step to
  undo, the query is saved in the file, reopening the panel on that sheet
  loads the query and offers Update table, and typing into the result is
  refused with a note to edit the source instead. Everything that reads the
  result sees the live answer, not the one it was created with: a query
  over it, CSV and Excel export, print, a chart or a pivot of it all agree
  with the grid. Update table reaches collaborators like any other edit,
  and a query result cannot read from itself. Older builds open such a
  file and show the result as it was when last saved.
- **A new workbook shows you the product, in your language.** An empty file
  now opens a small sales pipeline that uses everything dash does: a
  **Pipeline** dataset of 24 deals (a column formula, a totals row that
  follows the filter, a Stage validation list, a highlight and a data bar,
  and a comment thread on the biggest deal); a **Welcome** spreadsheet that
  sums across into it and lists ten things to try, each one a click on this
  workbook; a **By region** pivot whose grand total is the dataset's; a
  stored **dashboard** of KPIs, a bar, a pie and a table that filter each
  other; and a four-step **story**. Sheet names, columns, stages, the tour
  and the story's captions are written in the reader's language when the
  file is created, and the formulas that name a translated sheet still add
  up. It boots as fast as a one-cell workbook. The tour sends you to the
  dashboard and the story by what they are, “from the top bar”, so it stays
  true when the bar's tools show icons only.
- **Clicking a dashboard bar filters.** Clicking ON a bar did nothing — the
  bar sat over its click target — and only the empty space above it worked.
- **A comment marker is no longer a Tab stop.** Tab at a dataset's last
  column landed on a comment marker rows away instead of leaving the grid;
  the comments pill still lists every thread for the keyboard.

- **Data ▸ Remove duplicates… and Data ▸ Trim whitespace.** Excel's dialog:
  click anywhere in a block on a spreadsheet (or drag a range), and it offers
  the block with "My data has headers" guessed and a checkbox per column,
  labelled with the header text. Values compare as Excel compares them — text
  ignoring case and never trimmed, numbers by their underlying value (1 and 1.0
  match; the text "1" does not), a date as its serial, blanks as blanks — the
  first row of each set is kept, the rest close up within the range, and the
  banner says "3 duplicate values found and removed; 5 unique values remain."
  On a dataset it lists the columns and deletes the repeated rows with their
  hand corrections. One ⌘Z puts every row back. Trim whitespace removes
  leading, trailing and repeated spaces from the selected text cells (Sheets'
  Data cleanup). A column-header click or ⌘A is clipped to the used range,
  so the blank rows below the data are not counted as duplicates, and a range
  holding part of a spilled array is refused (Excel refuses changing part of
  an array) rather than moving a spill's values away from their rows.
- **Big spreadsheets open, scroll and recalculate without stalling.** A
  spreadsheet with 20k rows beside a formatted but empty column took about
  30 s to open (95 s measured on a loaded machine), and a 50k x 10 grid with
  10k formulas did not open in five minutes: finding the block under the
  cursor for "Make A1:C40 a dataset" re-read a whole column for every row it
  grew by. It now reads each cell about once and gives the same answer. On
  the same grid, scrolling no longer lists every cell on each frame to ask
  whether the sheet is empty, an edit no longer recalculates the workbook a
  second time just to re-letter that button, and numbers reuse their
  formatter instead of building one per cell.
- **A sheet or column name is always shown as typed.** Names holding `$&` came
  out garbled in questions, notices and the name of a duplicated sheet, and a
  sheet called `{n}` was asked about as its row count.
- **Group rows and columns, as in Excel's Data ▸ Group.** On a spreadsheet,
  select rows (or whole columns by their letters) and press Alt+Shift+→, or
  Data ▸ Group; Alt+Shift+← or Data ▸ Ungroup takes a level off. Groups nest
  up to seven levels. An outline bar beside the row numbers (and above the
  letters) draws each group's bracket with a −/+ button that collapses and
  expands it, and level buttons 1 2 3 … that show the outline down to that
  level. Collapsed rows and columns leave the grid, the arrows skip them, an
  inner group you collapsed stays collapsed when its outer group is expanded,
  and each click is one undo step. The outline is saved in the workbook and
  synced to collaborators (`rowOutline` / `colOutline`, optional and additive:
  an older dash shows every row and keeps the outline through a save). The cursor never sits
  in a collapsed group: arrows, Enter and Tab step over it. Delete, cut, paste
  and fill change the hidden cells of a range too, as in Excel, and say how
  many.
- **Typing down past the bottom of the window keeps every character.** On a
  spreadsheet, each entry below the last visible row lost its first letter.
- **Pivot tables have a field editor, and open like any sheet.** Click a
  pivot's tab and it shows where the grid was, with its fields in the
  properties panel: drag a column (or pick it) into Rows, Columns, Values or
  Filters, choose Sum, Average, Count, Min, Max, Median or Distinct for each
  value, tick which values a filter keeps, and switch subtotals, grand totals
  and (blank) groups. Values print in their column's format, so money stays
  £. The pivot tab used to say "open it from ＋ Pivot" and the Grand total
  column was cut off at the edge of a side panel.
- **Chart charts what you selected, and has an editor.** Select the columns
  first: the numbers become the series and the first text column the
  categories (it used to chart the first three numeric columns whatever was
  selected). Click the chart, or its Edit button, and the properties panel
  edits it: type, title, categories, how rows are summed, legend, and a series
  list with a colour each. The value axis wears the column's format (£, %).
  A line through categories with no order (Region) is drawn as bars and says
  why; "Draw a line anyway" draws it.
- **3D is off the toolbar.** It is a developer tool for now; a story step that
  already holds a 3D view still plays it.
- **The column filter lists values the way the column shows them** — £4,300,
  not 4300 — and a search for "4,300" finds it.
- **Typing into a spreadsheet cell reads what you meant, and sums add up.**
  `15%` is stored as 0.15 and shown as 15%; `$5`, `£1,234` and `€3,50` are
  numbers that keep their currency symbol; `(5)` is −5; `2026-03-04` and
  `Mar 4 2026` are dates. `3/4/2026` still stays as text, because it could be
  either day. Pasting text into a spreadsheet reads it the same way. Before,
  all of these were stored as text, and formulas then read the text `15%` as
  15: a SUM over 10, $5 and 15% said 30 instead of 15.15. Formulas now treat
  text as Excel does. A range in SUM, AVERAGE or COUNT skips text, arithmetic
  on text that is not a number gives #VALUE!, and `=10*15%` is 1.5. `SUM(1, 2, 3)`
  now adds every argument; it used to stop at the first one.
- **The formula bar shows what you typed.** A cell reading 100% shows `100%`,
  not `1`, and a currency cell shows `$300.50`.
- **A formula with a mistake in it is not entered.** `=A11+` used to go in and
  show #VALUE!. Now the cell stays open, the problem is shown under it, and Esc
  cancels. The formula bar does the same.
- **CSV export no longer lets a cell run as a formula.** Text starting with `=`, `+`, `-`, `@`, a tab or a return is written with a leading `'`, so opening the CSV in Excel or Sheets shows it as text.
- **Neutral title while sealed, matching the saved file's title.**
- **A sealed workbook deletes this browser's earlier plaintext recovery copy and version history of itself** on open; other workbooks' copies are untouched.

- **Password-protected workbooks open again.** The file showed its password
  prompt and then failed with "This file could not start" over it, because the
  file's loader took the prompt for an app that had not started. Dash now tells
  the loader it is waiting for a password, and the same for a file it cannot
  open.

- **Every field looks the same, in light and dark.** Text fields, selects,
  text areas and colour wells across dash share one look: the same border,
  fill, corners and height, and the same focus ring. It matches slides. Before,
  each panel and dialog styled its own fields, so they drifted apart. The
  formula bar, tab rename and story captions were boxless until hovered, and
  are now ordinary fields.

- **Save a copy keeps you on the original.** The copy is written and you go
  on editing the file you opened: ⌘S, the automatic save and the unsaved dot
  all stay with the original, and the message says so. Before, the copy quietly
  became the file you were editing.

- **A recovered copy that looks older than the file says so.** When the copy
  kept in this browser predates the file you opened, the banner warns you and
  makes "Keep the file" the default, with "Restore anyway" beside it. It is
  still offered, because two devices' clocks can disagree, and keeping the file
  does not delete the copy.

- **When crash recovery is off for a large workbook, dash tells you.** If the
  workbook is too large to keep a backup copy, a message says so once and asks
  you to save often, instead of the message about a browser that keeps no
  backups.

- **Portuguese.** dash's interface is available in Portuguese, the eighth
  language beside English, Japanese, Simplified and Traditional Chinese,
  Spanish, French, German and Italian. The translation rig now finds the
  languages from the catalogs on disk instead of a fixed list, so it can no
  longer report a set complete while a language it was never told about is
  missing strings. The type label in a column header now stops short of the
  column letter, which longer type names in Italian and Portuguese used to
  overlap.

- **Renaming a sheet renames it everywhere.** `=SUM(Pipeline!D1:D8)` names the
  sheet by name, and renaming the tab used to leave it pointing at a sheet that
  no longer existed — the starter workbook's own cross-sheet totals read
  `#REF!` after the first rename. Now every formula, column expression and
  defined name that named the sheet is respelled in the same edit, and one undo
  takes the name and the formulas back together.

- **Inserting or deleting rows moves the other sheets' references too.** A row
  added inside Pipeline now widens `Pipeline!D1:D8` on Scratch to `D1:D9`,
  exactly as it already moved Pipeline's own formulas; before, the range stayed
  put and the total quietly summed eight of nine deals. A reference to a deleted
  row becomes `#REF!` on every sheet, never the row that slid into its place.

- **Enter after a Tab run comes home.** Type Widget⇥12⇥4.50⏎ and the cursor
  lands on the next row's first column, not diagonally two columns over. The
  selection model already knew how; the editor's commit never asked it, and a
  document change mid-run forgot the run. A new rig drives the real editor.

- **A word in a number column is marked, not hidden.** A dataset column typed
  Number used to accept "hello" and say nothing; the total silently left it out
  and a formula reading it gave `#VALUE!`. The cell now wears the same ring a
  validation failure wears, with the reason on hover, and the column header
  counts it.

- **The formula bar follows a paste and a right-click.** Both moved the cursor
  without re-reading the cell, so the bar described the value from before.

- **Restoring unsaved changes or an old version keeps this workbook's own
  sharing room, keys and identity.** A restore brings back the CONTENT of a
  snapshot; the snapshot's copies of the docId, the room and its keys, and the
  read-only and template flags are now ignored, the same way slides' restore
  gate treats them. Snapshots share one browser store on file://, so any page
  opened there could have filed one under this workbook's id, and Restore
  would have moved the workbook into that page's room.
- **Stopping sharing or rotating its keys now marks the workbook unsaved.**
  Rotating the keys is how you cut off everyone you sent a copy to, and it only
  takes effect once the file holds the new keys. It used to change the workbook
  without lighting the unsaved dot, so closing the window threw the rotation
  away with no warning and no automatic save. Turning sharing back on after
  stopping it does the same.

- **A live-show audience copy no longer presents itself as an editor.** Its
  role was checked as "anything but reader", so it offered its show ticket to
  the relay as write access and appeared as an Editor to everyone else. Only a
  writer copy now does either.

- **An edit made while a save is writing is no longer marked saved.** Every
  save — ⌘S, the automatic save to the file, Save a copy, Save as new workbook
  and the in-place update — now goes through one queue that writes a snapshot
  and clears the unsaved dot only if nothing changed while it was writing.
  Before, the dot went out when the write finished, so a keystroke made in that
  second was missing from the file and nothing said so.

- **Dropping a workbook onto the window can no longer write the old one into
  it.** An automatic save that was mid-write when the file was dropped used to
  finish into the NEW file's handle. The swap now waits for it.

- **After "Update this file", this window stops saving to it.** The page is
  still the old version, and its next automatic save would have put the old
  version back. ⌘S now says to reload first.

- **Save a copy clears the unsaved dot** when the copy holds everything — it is
  the file you carry on working in — and a failed copy says so instead of
  failing silently.

- **Sheet tabs along the bottom**, where every spreadsheet has kept them since
  Excel 5. They were a list inside the left panel; that panel is gone, and the
  grid is about 200px wider at every window size. Drag to reorder — and because
  sheet order is part of the document, one undo puts a dragged tab back where it
  was rather than at the end.

- **The totals row is a control.** It used to display `SUM` and `AVG` while the
  only way to set one was a dropdown in the properties panel, one column at a
  time — a readout with no way in. Click the cell and choose. Making it
  reachable immediately surfaced two things nobody could see before: `count`
  was borrowing the column's money format and reading `count £8.00`, and a
  custom-formula total rendered as `[object Object]`.

- **Totals, the chart and the status bar now agree with the grid.** Filter a
  column and every one of them follows. Before this they disagreed: four rows
  worth £69,050 sat under a footer reading £97,050, beside a chart still drawing
  a bar for two of the rows the filter had removed. This is the same rule
  Excel's own tables use — a table's totals row is `SUBTOTAL`, which ignores
  hidden rows.

- **The chart stays with the sheet it was made from.** Switching sheets used to
  leave it painting the sheet you had left, and the next edit blanked it to an
  empty axis with no explanation. It now names its sheet and offers to follow.

- **Find** — ⌘F. The grid only ever holds about forty rows in the page at once,
  so the browser's own find reports values that are plainly in your file as not
  there. This one searches the file, scrolls to the match and selects it. It
  searches what the filter leaves showing, so it will never jump to a row you
  have hidden. Replace refuses computed columns and formulas, and counts every
  refusal out loud.

- **Saving tells you what happened.** Every outcome now says so — including the
  one that matters: on a browser without in-place file writing (Firefox,
  Safari, iOS) a save is a *download*, and the file you have open is left
  untouched. Same keystroke, completely different outcome, and previously
  nothing distinguished them. The first save of a new workbook also used to
  leave the unsaved dot lit after writing the file.

- **Formulas are written in a dialog**, not a browser prompt. Native prompts do
  not exist in embedded webviews, sandboxed frames, or a tab where you have
  blocked extra dialogs — the Formula button was simply dead in all of them. The
  replacement lists the columns you can name and checks the expression as you
  type.

- **Redo has a button.** The shortcut always worked; a mouse user who over-undid
  had no way back.

- **Eight interface languages** — English, 日本語, 简体中文, 繁體中文, Español,
  Français, Italiano, Deutsch. Numbers follow the language you pick, so a
  workbook formatted `#,##0.00` reads 1,234.50 in London and 1.234,50 in Berlin
  from the same bytes. The language never enters the file.

- **Opens in about a tenth of the time** — measured 952ms to 93ms on the starter
  workbook. And a file that did not finish downloading now says so, in a message
  that needs no JavaScript, because a truncated file cannot run any.

- **A crash no longer loses the work.** Recovery snapshots were being written
  and never read back. If this browser cannot keep a local backup at all — some
  private-browsing modes — it now says so rather than implying a safety net.

- **Read-only workbooks refuse writes.** An `.xlsx` import could previously add
  sheets to a workbook the format version had declared unwritable.

- Comment threads on cells that survive sorting and say so when their row is
  deleted; a validator that reports damage rather than refusing to open;
  drag-and-drop to open a file, which used to navigate away from your workbook
  and take unsaved edits with it; a `?` shortcut card generated from the key map
  itself; and ⇧Space selects the row, which had never worked.

- **Dark theme works the way it does in every other Bento app.** Dash was
  themed through a mechanism of its own — the only one of the four apps that
  was — and it meant a stylesheet shared across the suite could not have
  themed dash at all. The palette is unchanged, light and dark, value for
  value; the switch underneath it is now the shared one. An existing theme
  preference carries over. Controls (buttons, inputs, chips) take the shared
  10px radius rather than dash's 7px, so a button looks the same here as in
  slides, spaces and type.
- **A value too wide for its column can be read by hovering it.** Cells clip
  with an ellipsis, and until now the rest of the value was simply gone — the
  only way to recover it was to click the cell and read the formula bar, once
  per cell, down a column you were trying to scan. Hovering now shows the whole
  value.

  Only where it is actually needed: whether a cell clips depends on the
  rendered glyphs, the column width and the font the reader got, so it is
  measured on hover rather than guessed when the grid is drawn. A value that
  fits gets no tooltip, and dragging a column wider takes the tooltip away
  again.

- **The 3D view answers to the filter, says what it is showing, and no longer
  opens on a plot of one column against itself.** Three faults, and the third
  is the one that made the other two hard to see.

  Filtering the sheet changed the grid, the status bar, the footer and the 2D
  chart, and left the 3D plot drawing every row — filter the starter workbook
  to one region and three readouts said "3 of 8 rows, £50,750" beside a picture
  of all eight. It subscribes to view changes now, and reads the same vector the
  footer totals do, so the plot cannot describe a different population from the
  numbers beside it.

  Axis titles, the colour legend and the count of rows dropped for having no
  value existed, and were drawn only by the no-WebGL fallback — so the browser
  that could not render in 3D got the labelled picture and every ordinary
  browser got an unlabelled one. They are drawn over the plot now. The dropped
  count is the part that matters: values with no number are left out rather than
  plotted as zero, which is right, and until now nothing said so.

  And the default binding took the first three numeric columns, which on the
  starter workbook meant Value, Probability, and Weighted — a column defined as
  Value × Probability. The third axis was a function of the other two, so the
  cloud was a surface and told you nothing. A column with a formula is no longer
  used as an axis while a stored one is available; and where a sheet has only
  two independent measures, it opens as 3D bars over two categories instead,
  which is both true to the data and the view a spreadsheet cannot draw.

- **The top bar is laid out like slides' and spaces'.** Undo and redo sit
  beside the title, then the tools, then Share, Save, 🌐 and ?. Save is the
  dark primary button. The version number and the settings button left the
  bar: click the bento/dash mark for About, and Settings is in About.

- **Sharing has a Share button with a panel, as in spaces.** It shows your
  name, who is here, and three copies to send: a reading copy, an invite to
  edit, and a view-only copy that follows along live. Nothing connects until
  you press Go live, or send a live copy. The button says "Share", or "Live"
  while you are connected, at every window width. Before, one click on "Start
  live session" went live with no panel, and on a narrow window the control was
  an unlabelled dot. A workbook that was saved while shared now reconnects when
  it is opened, so an invite or view-only copy works for the person you send it
  to.

- **The Save ▾ menu is one line per item**, with an icon; the explanation is
  the tooltip. Version history, Copy document JSON and Replace from JSON moved
  here from About, and **Start from scratch…** replaces every sheet with one
  blank sheet (⌘Z brings the workbook back). "Save read-only copy…" is now
  "Save a reading copy…" in the Share panel.

- **🌐 changes the language at once**, without reopening the file.
  Portuguese is now offered in the list.

- **Comment is a button in the bar**, beside the other tools (⌘⌥M still
  works). Comments use the app's one accent colour instead of purple.

- **Phones get a bar that fits.** The bar measures itself and folds the tools
  under ＋ and the rest under ⋯, which holds About, Settings, the language,
  help, Share and the Save list. On the narrowest phones the bar scrolls, never
  the page. The properties panel opens from a Format button and has a close
  button, and a tap outside it closes it too.

- **A stored language setting can no longer stop a workbook opening.** The
  language choice is shared by every Bento file in the browser, and an odd value
  in it — including the `x-pseudo` translation-check language — made dash fail
  with "This file could not start". Numbers now fall back to the browser's own
  language, then English.

- **The properties panel shows only what applies to what you selected.** A Text,
  Date, Yes/No or Category column no longer shows a number format, a Total, or
  an empty Formula field with another column's expression as its placeholder;
  Formula appears on a formula column, Total on the number types.
- **One Number format control.** A cell used to show a format dropdown, a
  Pattern field and a "Shows as" box, and a dataset showed a cell Pattern and a
  column Format as well. Now there is one dropdown (General, Number, Currency,
  Percent, Date, Time, Text, Custom…) with a live sample under it. The pattern
  field appears only for Custom…. On a dataset, "Apply to" chooses this column
  or just these cells. Time is new: `2:30 pm` becomes `14:30`.
- **An unset colour shows as an empty well.** Text colour and Background used
  to show a grey or cream swatch when nothing was set, so an unformatted cell
  looked formatted. They are struck-through empty wells now.
- **Checkboxes in the panel are plain checkboxes**, not full-width boxes that
  looked like empty text fields.
- **A formula over money is money.** `Value * 2` on a £ column makes a Money
  column with the same £ format. A plain number column no longer prints `8600`
  beside `24,800`: without a pattern it does not group thousands (as Excel's
  General does not), and a `#,##0` pattern groups every value.

- **The formula dialog says what is wrong as you type.** `Value * 2 +` now says
  "Something has to follow “+”" and keeps Add off, as do a missing bracket, a
  stray `%`, an unknown function or a leading `=`. Below the field: the sheet's
  columns to click in, and every function with its arguments, narrowing to the
  name you are typing (↓ and Enter insert one). Editing the starter's Weighted
  formula no longer reports its columns as unknown.

- **Clicking a column header selects the column; it no longer sorts.**
  Shift-click extends the selection and ⌘-click (Ctrl-click) adds a column,
  on datasets and on spreadsheet column letters alike. Sorting is in the
  header's ▾ menu and the right-click menu. After a sort or filter, the
  selected cell stays on the same record instead of the same screen position.

- **Double-click a column name to rename it** right on the grid. Enter keeps
  the new name (one undo step), Escape leaves it as it was.

- **＋ Add a column asks for the type** as well as the name. The type label on
  each column header is larger (11px) and no longer crowds the column letter.

- **Copying shows what was copied.** ⌘C or ⌘X draws a moving dashed border
  around the range until you press Escape, make the next edit, or paste.

- **Click a cell to put it in a formula.** While typing a formula, after `=`,
  an operator, `(` or `,`, clicking a cell or pressing an arrow key inserts
  its address instead of finishing the edit. Shift-click, shift-arrow or a
  drag makes a range, shown highlighted on the grid. Clicking another sheet's
  tab inserts a reference to that sheet (`Pipeline!A1`), which the arrow keys
  then move. Enter finishes the formula. This works in spreadsheet cells and in
  a dataset's per-cell formulas, where a sorted view still refers to the right
  row.

- **Escape closes the Story panel.** A pivot is a sheet now, so Escape does
  not leave it — its tab strip does, as in Excel.

- **New sheets are called Sheet3, Sheet4…** (Hoja3, Tabelle3…), whichever kind
  you add, instead of "Spreadsheet".

- **The keyboard reaches the whole window.** Tab goes through the top bar, the
  grid, the panel and the sheet tabs, each with the same focus ring slides uses;
  Enter presses a focused button. Inside the grid Tab still moves cell to cell,
  and leaves the grid at the last column; F6 jumps between the areas. The kind
  word on a sheet tab is 11px, up from 9.5.

- **More of dash speaks your language:** the Total choices (Sum, Average…) and
  the footer's SUM/AVG, the 3D kind button and messages, and every
  note from importing or exporting an Excel or CSV file — rewritten to say what
  happened and what to do, in all eight languages.

- **Dates and times are values you can calculate with.** On a spreadsheet,
  `=A4+1` is the next day, `=B1-A1` is the days between two dates,
  `=DATE(2026,3,4)+1` works, and `=TEXT(A4, "dd mmm yyyy")` prints 04 Mar 2026;
  all four used to say #VALUE!. Typing `2026-03-04 14:30`, `9:05` or `2:30 PM`
  (or pasting them) stores a date and time or a time with its format, and the
  cell's number format offers **Date and time**. A cell can show a date in any
  Excel pattern (`d mmmm yyyy`, `h:mm AM/PM`), with month and day names in your
  language. New: TIME, TIMEVALUE, HOUR, MINUTE, SECOND, DATEDIF, NETWORKDAYS
  and WORKDAY; WEEKDAY takes Excel's second argument; MIN and MAX find the
  earliest and latest date; times and datetimes sort in order. `=NOW()` and
  `=TODAY()` show your local time — they showed the raw UTC instant, and a
  TODAY() that was a day out for half the world. EDATE now stops at the end of
  a shorter month (31 January + 1 month is 28 February, not 3 March). A
  dataset's dates with a time of day keep that time through an Excel export
  and re-import. A date is still saved as the readable text it always was, so
  older versions of dash open these files and show the same dates. `3/4/2026`
  is still kept as text rather than guessed.
- **Colours from a workbook draw only as colours.** A conditional format's
  colours (colour scales, data bars, a rule's fill and text colour) and a
  chart's series colours are checked before they are drawn: a value that is
  not a colour is left out (a data bar keeps its default colour, a dashboard
  series draws grey) instead of being written into the page as it was.
- **A workbook's own values reach the page only as values.** A column width
  that is not a number opens at the default width, a column id that could not
  sit in the page is renamed with its data, cells and totals moving with it,
  and row numbers that are not whole numbers are renumbered — the file still
  opens and no column is lost. A dashboard tile's position and a story step's
  caption are drawn the same way.
- **Formulas give Excel's answers in more places.** `=AVERAGE(A:A)`,
  `=SUM(1:1)` and `=SUM(Data!B:B)` work: whole columns and rows were refused
  with "“:” cannot go there", and now cost the same as the range of cells the
  sheet actually fills; they stay `A:A` when rows are inserted or a formula is
  filled down. `=CONCAT(B1:B3)` joins the three cells into one, as Excel does
  — it spilled one value per cell. New: FILTER, SORT, UNIQUE and SEQUENCE,
  which spill like TRANSPOSE; XMATCH; ROW, COLUMN, ROWS and COLUMNS; PI, NA,
  ISERR and MROUND; and the dotted names newer workbooks use (STDEV.S,
  STDEV.P, VAR.S, VAR.P, MODE.SNGL, PERCENTILE.INC, QUARTILE.INC, RANK.EQ).
  `TRUE&"x"` is "TRUEx", not "truex". Typing `1,000,000` keeps its grouping
  and shows 1,000,000 (it showed 1000000), and `1,234.5` shows 1,234.5.
- **LET, LAMBDA and Excel's newer array and text functions.**
  `=LET(rate, B1, qty, B2, rate*qty*1.2)` names the parts of a calculation;
  `=LAMBDA(x, x*1.2)(B4)` is a function written in the cell, and a LET name
  can hold one and call it. MAP, REDUCE, SCAN, BYROW, BYCOL and MAKEARRAY
  take a LAMBDA (or a function's name: `=BYROW(A1:C9, SUM)`). TEXTSPLIT,
  TEXTBEFORE and TEXTAFTER split text with every option Excel has; HSTACK,
  VSTACK, TAKE, DROP, CHOOSECOLS, CHOOSEROWS, WRAPROWS, WRAPCOLS, TOCOL,
  TOROW and EXPAND reshape arrays and spill the result, padding with #N/A
  as Excel does. An empty argument to these and to SEQUENCE, SORT, UNIQUE
  and IF means the default, as in Excel: `=SEQUENCE(3,,5)` is 5, 6, 7 and
  `=IF(TRUE,)` is 0. The older functions (LEFT, VLOOKUP, IFERROR…) still
  refuse an empty argument, because Excel reads it there as 0, not the
  default. `=IF(TRUE, A9)` over a blank A9 is blank, not TRUE.
  Exported workbooks write the newer functions with the `_xlfn.` prefix Excel
  needs (it opened them as #NAME?), and an Excel workbook's LET, LAMBDA,
  TEXTSPLIT, TAKE and the other functions above import live. XLOOKUP, FILTER
  and the rest keep Excel's saved value, as before.
- **Finance, date and trend functions, with Excel's answers.** XIRR and
  XNPV over dated cash flows; RATE and NPER; IPMT, PPMT, CUMIPMT and
  CUMPRINC for a loan schedule; SLN, DDB and DB depreciation; EFFECT,
  NOMINAL and MIRR. YEARFRAC with all five day-count bases, DAYS360, WEEKNUM
  (every return type, 21 for ISO) and ISOWEEKNUM, and NETWORKDAYS.INTL /
  WORKDAY.INTL with any weekend. FORECAST (and FORECAST.LINEAR), TREND,
  GROWTH, SLOPE, INTERCEPT, RSQ and STEYX; PERCENTRANK, RANK.AVG, and
  AGGREGATE to total a range while ignoring its errors. BASE, DECIMAL, ROMAN
  (all five forms: ROMAN(499,4) and ROMAN(499,FALSE) are "ID"),
  NUMBERVALUE, UNICHAR and UNICODE. RATE and XIRR refuse with #NUM! when they
  do not settle on a rate rather than report one that is not. An Excel
  workbook's ROMAN, YEARFRAC, XIRR and the rest import live; a TREND or
  GROWTH keeps Excel's saved value, since dash fits a single x and Excel's
  multiple regression would otherwise turn into #REF!.
- **HYPERLINK.** `=HYPERLINK("https://…", "Report")` shows "Report",
  underlined, with a small ↗ that opens it in a new tab; Ctrl+click (⌘+click)
  on the cell does the same, and a plain click still just selects. Only
  http, https and mailto addresses ever open — a `javascript:`, `data:` or
  `file:` address shows as plain text and no click does anything with it.
- **A table can sit inside a spreadsheet's grid.** A table placed on a grid
  draws there: its header row with the column names and type chips, banded
  rows in the column's own format, its totals row, one outline and a name tab
  — and it is no longer a tab of its own (the ☰ list still opens it as a
  sheet). Typing, pasting, filling and Delete inside it write the TABLE, with
  the column's type, in one undo step; the grid's own cells under it are kept,
  hidden, never overwritten. `=SUM(Sales[Amount])` and an A1 reference into
  the table recompute as you type. **Insert ▸ Table** places a new empty table
  at the selection (asking first if it would hide cells that hold something),
  and a 100,000-row table scrolls as a dataset does. Files without a placed
  table open exactly as before. Paste Special, Text to Columns, ⌘B and the
  Cell panel's formats respect the table too, a copy inside it takes what it
  shows (never the hidden cells), and dragging a tab past a placed table's
  place in the workbook moves the tab you see.
- **Format as table (⌘T / ctrl+T) and Convert to range.** Click in a block
  of cells (or select a range) and press ⌘T, ctrl+T or ctrl+L — or Insert ▸
  Table — and dash asks Excel's question, "My table has headers", with its
  guess filled in. The block becomes a table named Table1, Table2… right where
  it was, every value kept exactly as it was (a column is typed only when that
  changes nothing, so `02134` stays `02134` and a column mixing numbers and
  text still adds up), so every formula that pointed at those cells keeps its
  answer and `=SUM(Table1[Amount])` works at once. A column whose every cell
  held the same formula becomes a calculated column; any other formula (one
  reading a rate cell outside the block, a running total) cannot stay a
  formula in a table, and dash names those cells and asks before keeping
  their values instead. One ⌘Z undoes the whole conversion. Right-click a table's name tab
  for **Convert to range**: its values come back as plain cells, header row
  included, every formula naming the table rewritten to the cells it meant,
  again in one undo step (a calculated column over columns called `Q1` or
  `FY2024` comes back as formulas over the right cells). In a shared session
  Convert to range, and the undo of Format as table, now remove the table for
  everyone instead of leaving it on a collaborator's screen, and a dataset with a
  tab of its own becomes a spreadsheet for everyone too. Once somebody else has
  worked in that, undoing the conversion is refused, and you are told. A range touching
  another table is refused with
  Excel's message. A structured reference such as `Sales[Amount]` can now be
  typed into a cell (it was refused as a stray bracket). Over empty cells or a
  single row, Insert ▸ Table still places a new empty table. In a browser tab
  ⌘T stays the browser's; the toolbar's Table button does the same thing.

- **Rows and columns can be inserted and deleted in a spreadsheet.** Right-click a
  cell, a row number or a column letter; or use Data ▸ Rows and columns…, which
  also works on a phone and from the keyboard. Formulas and names in the whole
  workbook move with the cells, and so do merged cells, validation, protected
  ranges, groups, the print area, charts and the "Excel had" marks. New rows look
  like the row above. One Undo puts it all back. Through a table on the sheet, a
  row is added to or taken from the table too, as in Excel.
- **Two people can do it at the same time.** What somebody types stays in the row
  they see, also while another person inserts above it: the open cell, the
  selection and the formula being typed move along. If somebody deletes the row
  you were typing in, you are told, with your text. Undo finds its cell after
  somebody else's insert. A row you put in and somebody else has filled stays when
  you undo it, and you are told.
- **Undoing a delete never writes over newer work.** The rows, columns or sheet
  come back with the last thing anybody wrote in them, also what a colleague
  typed there after you deleted them. Who is typing in a sheet that somebody else
  deletes is told, with the text. Two people cannot delete the last two sheets
  together.
- **A formula goes on meaning the same cells.** `=SUM(Data!B2:B5)` with its last
  rows deleted ends earlier, and is whole again when they come back: after undo,
  after saving and opening, for a colleague, and in whatever order you and others
  rename, delete and bring back rows and tabs. A formula never slips to another tab that
  took a deleted one's name; it says `#REF!` until its own is back. The name of a tab that
  was renamed or deleted, typed anew, is `#REF!` too, as Excel would refuse it. If a script, an
  AI edit or an earlier version changes the formula in the file, what it wrote counts.
- **Two people can name two tabs the same at once.** The first keeps the name, the
  other becomes "Report (2)" for everyone, and every formula reads the tab it was
  written for.
- **"Start from scratch…", and turning a dataset into a spreadsheet, reach everyone**,
  and undo brings all of it back, comments too.
- **A whole column of a dataset keeps working** when the dataset becomes a
  spreadsheet, and `=SUM(A2:A1048576)`, a column without its heading, is
  calculated, also after a row is deleted, filled down or across, and to and from
  Excel. It said the range was too large.
- **Find on a spreadsheet no longer stops it.** With the bar open, nothing was
  calculated or drawn any more after the next edit. Find looks in datasets, and
  now says so. Nor does the bar lose the cursor any more while you type in it.
- **A validation rule that reads another tab** follows when that tab is renamed.
- **Columns called "Constructor" or "Prototype"** reach the others in a shared
  workbook. The whole table did not.
- **A damaged or hostile edit cannot stop a workbook.** What arrives from others is
  checked as closely as a file, and one edit that makes no sense is left out
  without the ones after it.
- **Large workbooks calculate faster.** The workbook is worked out once for each
  change, and no longer once for the grid, once for each chart and once for the
  region label. Many formulas that read one cell no longer take many times longer.
- **A dataset column no longer comes back empty** when two people delete it, or
  give it another type, and undo that at the same time. What others type, name or
  colour in it while it is deleted and undone stays, also for who catches up later
  from a saved copy. What is typed while somebody gives a column another type,
  choices or a link can be lost; its author is told.
- **After Reset access, the sentence that an older copy is not shared stays long
  enough to be read,** whatever else is said meanwhile.
- **An edit works out only what depends on it.** With 100,000 formulas that is
  0.1 to 0.8 seconds in place of 2.5. Rows put in or deleted, a new tab name, a
  defined name or an edit of a dataset take 0.8 to 1.6 seconds.
- **Data ▸ Recalculate everything** (Ctrl+Alt+F9) works out every formula again
  and says so if a result on the screen was wrong.
- **Charts of a dataset follow a colleague's edit** at once.
- **Hide and show rows and columns** from the same menu, on a phone too. Hidden rows
  are not printed, SUBTOTAL(109) leaves them out, and they go to Excel and come
  back, with groups. Two people hiding different rows both have their way.
- **Freeze panes on a spreadsheet.** Freeze rows, columns, or everything above and
  left of a cell. They stay in place while you scroll. Files that already had
  frozen panes did not show them on a spreadsheet; now they do.
- **A hidden column of a dataset goes to Excel**, hidden there too, and the export
  says so. It used to be left out without a word, and formulas that read the
  columns after it pointed at the wrong ones.
- **Several rows at once.** Shift-click or drag over the row numbers, or drag over
  the column letters. ⌘-click picks rows that are not next to each other, and
  insert, delete and hide act on those and not on what is between.
- **Excel's value or dash's.** Where dash calculates another result than the Excel
  file had, the tip gives both, says which one is shown and that it does not change,
  and one click uses dash's formula from then on.
- **Opening and writing a large Excel file says so** while it works.
- **The last line of a spreadsheet's window is no longer covered** by an empty strip.

## [0.2.0] — 2026-08-03 (tagged, not published)

The first tagged version — a development milestone, never published. A workbook is one self-contained HTML file: the data, the grid,
the formulas and the charts, opening from `file://` with no backend.

- **One formula for a whole column.** A spreadsheet stores an expression per
  cell, so a 100,000-row model with twelve computed columns carries 1.2 million
  of them, each with range references that shift when you insert a row. Here it
  is twelve strings. `#REF!` and the shifted-VLOOKUP cannot happen, because
  there is no range to shift. About fifty functions, including `SUMIF`,
  `COUNTIF` and aggregates you can mix into a row expression —
  `Value / SUM(Value)` is a share-of-total column.

- **Errors stay visible.** A division by zero reads `#DIV/0!`, a circular
  reference reads `#CYCLE!`, and neither is quietly a zero — a total containing
  silent zeros is wrong and looks right.

- **Charts are bound to columns, never to a copy of the numbers.** Edit a cell
  and the chart moves; nothing in the file can disagree with the table beside
  it. A category with no data is drawn as a gap rather than as zero, because
  "we sold nothing" and "we do not know" are different claims.

- **Import the CSV somebody emailed you, and see what it decided.** Comma,
  semicolon or tab, quoted fields with commas and newlines inside them, a BOM,
  CRLF, ragged rows. Column types are inferred from the whole column and shown
  in the header, where one click changes them.

- **It refuses to guess a date order.** `03/04/2026` is 3 April or 4 March, and
  a column where every day is 12 or under cannot be decided from the data.
  Excel and every CSV library guess from your machine's locale, which moves
  dates by up to eleven months without saying so. This says so, imports the
  column as text, and waits for you.

- **The decimal comma is read per column, not per cell.** `1.234` is 1234 in
  Germany and 1.234 in Britain; deciding cell by cell reads half a column each
  way and the total is then wrong by a factor of a thousand.

- **Undo costs what the edit costs.** History is a log of typed inverses rather
  than copies of the workbook, so a ten-thousand-cell paste is one entry of ten
  thousand values. On a large sheet a snapshot costs 10 ms per keystroke; this
  costs bytes.

- **Sorting does not change your file.** It sorts a view, so clicking a column
  header leaves the document untouched and the file unmodified.

- **A file that cannot be read is never overwritten.** If the document block is
  damaged, or belongs to another Bento app, the workbook refuses to open,
  explains what it found, and offers the original bytes back — rather than
  showing an empty grid over your data and saving it.
