# How far is dash from Excel? December 2026

A repeat of the bounce test in `dash-excel-gap.md` (18 August), on `claude/dash-integration` with charts from cells
in it. **This is a report. Nothing in it has been built or decided.**

> **Step 2 is built** (24 December 2026): workbooks of several sheets calculate after import, and are compared with what
> Excel stored. See `docs/DECISIONS.md` of that day.
>
> **Step 1 of the build order is done** (24 December 2026): the formulas below, times, corrected cells, and a test of
> every function against Microsoft's examples. The rest of this page is as it was found.
>
> **Conditional formatting (step 8), fonts and sizes (step 9) and a pivot straight from cells (step
> 10) are built** (27 December 2026).

## The short answer

For lists, dash is already a good tool, and in places better than Excel. For an ordinary spreadsheet it is not there
yet, and an Excel file opens as an ordinary spreadsheet. Five things stand in the way, in this order:

1. **Some formulas give a different answer from Excel, with nothing said.**
2. **An Excel workbook with several sheets stops calculating across them.** Change the data sheet, and the summary keeps
   its old numbers.
3. **You cannot insert, delete or hide a row or column on a spreadsheet**, and right-clicking there does nothing.
4. **No sorting, filtering, conditional formatting, comments or pivot on a spreadsheet.**
5. **Saving back to Excel loses most formatting, and mostly without saying so.**

## How it was tested

- Eight jobs in the built app, in Chromium, on spreadsheet tabs: a budget, a sales report with pivot and chart, a
  timesheet, cleaning a messy list, a loan table with Goal Seek, stock with lookups, an invoice, and Excel files in and
  out. Real typing, clicks and touches.
- 97 formula results compared with Microsoft's documented examples and well-known edge cases. The first pass had three
  bad expectations of mine, which are corrected.
- An `.xlsx` with 30 features, made with an outside library, opened in dash, exported, and compared by another library.
- A workbook of 100,000 rows, timed on a shared machine: read the times as rough sizes.

**Not tested:** real Excel, Google Sheets side by side, Safari, Firefox, a real phone. "Better than" below is a judgement
from what those programs are known to do.

## What works, partly works, or is missing

**Need:** daily, weekly, sometimes; a judgement, not a measurement. **Size of the work**, compared with each other and not
in time: **S** a contained change in a few files; **M** a feature with its own screens, tests and translations; **L** changes
how sheets are stored, shared or calculated, or needs several features at once.

| What an Excel user expects | On a dash spreadsheet | Seen | Need | Size |
|---|---|---|---|---|
| **Numbers** | | | | |
| Formulas agree with Excel | **Partly, silently wrong** | 86 of 97. See the list below | daily | S |
| Adding up times | **Silently wrong** | `=SUM()` over 0:30, 0:45 and 8:15 shows 0. `=C2-B2` works; `=C2-B2-D2` is `#VALUE!` | weekly | S |
| Cross-sheet formulas typed in dash | Works | | daily | |
| Cross-sheet formulas from an Excel file | **Missing** | They arrive as fixed numbers. After `Data!B2` went from 10 to 1,000, `=SUM(Data!B2:B3)` still said 30. Said once, at import | daily | M |
| Common functions | Partly | 191 of my list of 473. See below | daily | M |
| Results take the format of what they came from | Missing | `$19.99 × 3` shows 59.97 | daily | S |
| **Rows, columns, lists** | | | | |
| Insert, delete, hide rows and columns | **Missing** | No menu, no key. #1135 has part of it and is not in this branch | daily | M |
| Right-click menu | **Missing** | Nothing opens on a cell or a row number | daily | S |
| Sort, filter | **Missing** | Only after turning the cells into a separate dataset | daily | M |
| Conditional formatting | **Missing** | Rules in an Excel file are dropped, and that is said | weekly | M |
| Format as Table (Ctrl+T) | Partly | Makes a table with named columns. No sort or filter in its header; typing under it does not extend it | weekly | M |
| Freeze panes | **Missing** | A freeze from an Excel file is kept, but row 1 scrolls away | daily | S |
| Remove duplicates, Flash Fill, fill handle, Goal Seek, grouping | Works | Jan → Feb, Mar and 1, 2 → 3, 4 | weekly | |
| Text to Columns | **Broken** | Does nothing, and logs an error | sometimes | S |
| **Reports** | | | | |
| Charts | Works, new | No stacked or sideways bars, axis titles or data labels | weekly | M (needs the shared chart engine) |
| Pivot table | Partly | Good, but only from a dataset, which is a **copy**: a later edit in the spreadsheet does not reach the pivot | weekly | M |
| Comments | **Missing** | Those in an Excel file are lost, with nothing said | weekly | M |
| Pictures, text boxes, shapes | **Missing** | Lost on import, with nothing said. An invoice has no logo | weekly | L |
| **Looks** | | | | |
| Bold, italic, colours, merge, wrap | Works | | daily | |
| Font, text size, strikethrough, vertical and rotated text | **Missing** | A title of 18 points arrives at the normal size | daily | M |
| Borders | Partly | None, box, or one side. No "all borders" in one step | daily | S |
| Print | Works | Page setup, print area and repeated rows. Page numbers come from the browser | weekly | |
| **Typing** | | | | |
| Dates | Partly | `2026-03-04` and `Mar 4, 2026` are dates. `3/4/2026`, `4-Mar-2026` and `Jan-26` stay text, silently | daily | S |
| Keyboard | Partly | Works: arrows with Ctrl, F2, Alt+=, Ctrl+D, R, B, I, U, E and `;`. Nothing: Ctrl+1, Ctrl+H, F4, Ctrl+Shift+L, F5, Alt+Enter, Ctrl+9 and 0, Ctrl+Shift+1 to 5, Ctrl with + and − | daily | S |
| AutoSum over a block | Missing | Works under one column | weekly | S |
| Validation | Partly | Works. A list taken from other cells is dropped on import, and that is said | weekly | S |
| Data tables and scenarios (what-if) | Missing | Goal Seek is there | sometimes | M |
| **Size and place** | | | | |
| 100,000 rows of values | Partly | Opens in 1.8 s and scrolls well; an edit takes 0.4 s | sometimes | |
| …with 100,000 formulas | **Too slow** | Opens in 12 s; **every edit takes 8 s**. The same as a dataset: 0.1 s | sometimes | L |
| Phone | Partly | Reading, charts and typing in the formula bar work. A double tap does not edit the cell | weekly | S |

### Formulas that give a different answer

| Formula | dash | Excel |
|---|---|---|
| `=MOD(-3,2)` / `=MOD(3,-2)` | -1 / 1 | 1 / -1 |
| `=ROUNDDOWN(-3.14159,1)` | -3.2 | -3.1 |
| `=FLOOR(3.7,2)` | 3 | 2 |
| `=2^3^2` | 512 | 64 |
| `=COUNTIF(range,"*es")` | 0 | counts words that end in "es" |
| `=COUNTIF(range,"<>57")` | counts the wrong cells | counts those that are not 57 |
| `=SUBSTITUTE("1 1 1","1","2",3)` | 2 2 2 | 1 1 2 |
| `=PROPER("76BudGet")` | 76budget | 76Budget |
| `=0.1+0.2=0.3` / `=1="1"` | false / true | true / false |

Wildcards fail in `MAXIFS` too, so probably in every function with conditions. None of these shows an error.

**Also silent, in datasets:** a cell corrected by hand, or given its own formula, is not used by a **pivot** (three rows of
1, 2, 3 with the 2 corrected to 99 still total 6, tested) nor, from reading the code, by a **story**. Dashboards use it, and
so do charts since this branch.

### Functions still missing, most used first

(As of the survey. Added since: the forty plain ones, from EXACT and TRUNC to SORTBY, FREQUENCY and ADDRESS, and INDIRECT, OFFSET, RAND and RANDBETWEEN.)

1. **Everyday:** INDIRECT, OFFSET, TRUNC, EXACT, CHAR, CODE, CLEAN, RAND, RANDBETWEEN, ISEVEN, ISODD, ISNA, ISNONTEXT,
   ISLOGICAL, ISFORMULA, QUOTIENT, SUMSQ, LOG, SORTBY, TYPE, N.
2. **Common in offices and schools:** SIN, COS, TAN and the rest of trigonometry, RADIANS, DEGREES, FACT, COMBIN, GCD, LCM,
   CONVERT, FREQUENCY, GEOMEAN, NORM.DIST and its family, T.TEST, LINEST, FORMULATEXT, ADDRESS, CELL, REGEXTEST,
   REGEXEXTRACT, REGEXREPLACE, PIVOTBY, GROUPBY.
3. **Specialist:** bonds, DSUM and the other database functions, engineering and complex numbers.

Those that are there were mostly right: the loan and investment functions, dates, lookups, and the newer LET, LAMBDA,
FILTER and XLOOKUP.

### What an Excel file loses on the way through dash and back

- **Kept:** values, formulas (also the ones dash cannot run), number formats mostly, colours, bold, merges, column widths,
  row heights, freeze, orientation, charts.
- **Changed or lost, and said:** conditional formatting, validation lists taken from cells, cross-sheet formulas, hidden
  sheets (they arrive visible).
- **Said in one direction only:** protection and groups. Exporting a dash workbook that has them says so; importing an Excel
  file that has them drops them silently.
- **Lost with nothing said:** comments, links, pictures, text boxes, shapes, sparklines, fonts and sizes, strikethrough,
  rotation, indent, border weight, red negative numbers, hidden rows and columns, the filter, defined names, print
  area and repeated rows, tab colours, the author.

The silent list is where someone sends a file back to a colleague and finds out later.

## Where dash is already better

- **One file that opens anywhere**, with nothing to install, and nothing sent out until it is shared.
- **Live editing end to end encrypted.** The relay cannot read the workbook. Neither Excel nor Sheets works that way.
- **Large lists.** A dataset of 100,000 rows with a calculated column takes an edit in 0.1 s, and the column cannot stop at
  row 200.
- **It says what it did.** Import and charts explain their guesses. Excel mostly stays silent.
- **Leading zeros and text that looks like a date are left alone.** Excel changes both.
- **Links between tables, kanban, gallery and calendar views** (Airtable's), and SQL, in the same file.
- **An empty or wrong cell is a gap in a chart.** Excel draws words as zero.

## What should stay different, and why

- **Datasets and spreadsheets stay two kinds of sheet.** That is what makes large lists fast and safe. The way between them
  should get shorter: today it makes a copy that goes out of date.
- **No macros (VBA).** A workbook that runs code on opening is the commonest way to attack an office. Say it on import.
- **No silent guess for `3/4/2026`.** It is two different days. Ask once per workbook, or follow the reader's language, and
  show it. Leaving it as text without a word is worse than either.
- **No connections to outside data.** It would break "contacts nobody".
- **`#N/A` and words are never drawn as zero.**
- **3D charts:** no.

## Build order

Each step stands alone. **Before first publication** means I would not put dash in front of Excel users without it.

| | Step | Why here | Size | Before publication |
|---|---|---|---|---|
| 1 | **Right numbers.** The formulas above, adding times, wildcards, corrected cells in pivots and stories. Then check every function dash has against documented results, as a test that stays | A spreadsheet that is quietly wrong loses its user for good | M | **yes** |
| 2 | **Excel workbooks stay alive.** Cross-sheet formulas and names calculate after import | Every real model has several sheets | M | **yes** |
| 3 | **Rows and columns.** Insert, delete and hide, moving formulas, charts, merges and names, also while others edit; the right-click menu; freeze panes | The first thing anybody tries | L | **yes** |
| 4 | **Sort and filter** cells where they are, and in a placed table; tables that grow | The commonest job after typing | M | **yes** |
| 5 | **Say everything Excel loses**, both ways | Cheap, and it makes the rest honest | S | **yes** |
| 6 | **Keys, dates and small things.** The keyboard list, date typing, formats carried into results, all borders, Text to Columns, AutoSum over a block | Many small irritations | M | yes |
| 7 | **The 20 everyday functions** | Old workbooks use INDIRECT and OFFSET | M | yes |
| 8 | **Conditional formatting and comments** on a spreadsheet, and in Excel files | The engines exist for datasets | M | no |
| 9 | **Fonts, sizes, vertical alignment**, and keeping them in Excel files | Imported files look wrong without them | M | no |
| 10 | **Pivot straight from cells**, live, on its own sheet or this one | Removes the copy that goes out of date | M | no |
| 11 | **Faster calculation**: only what an edit reaches | Large models | L | no |
| 12 | **Pictures and shapes** | Invoices, logos | L | no |
| 13 | **Stacked and sideways bars, axis titles, labels** | Needs the shared chart engine, so slides gains too | M | no |
| 14 | What-if tables, more functions, phone editing in the cell | | M | no |

If only one thing is chosen, choose step 1.

Step 3 meets a hard problem: cells are stored by address, so two people inserting rows at once needs a new kind of shared
edit (`dash-collab.md` §6.9). #1135 has code for a single person.
