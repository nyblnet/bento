# bento/dash

Spreadsheets, tables and dashboards where **one HTML file is the whole
workbook**: the sheets, the formulas, the charts, the reader and the editor. No
account, no server. You can mail it, and the person who receives it can read and
edit it with nothing installed.

What it does and what it does not do yet is in [CHANGELOG.md](CHANGELOG.md);
[HISTORY.md](HISTORY.md) is the log of how it was built. What is left before the
first release is in `docs/dash-release.md`.

Before changing anything here read `AGENTS.md`, `docs/PLATFORM.md` and
`docs/PARALLEL-WORK.md`. `dash/` is this app's ownership zone; `kernel/` is not,
and kernel changes are serialized.

## Run it

```sh
cd dash
npm install
npm run dev
npm run build:single   # → dist-single/Bento_Dash.bento.html (unsigned, a local build)
```

A build from source is not a release. It checks the same signed channel as a
released file (`releases/dash/manifest.json`), and only once the workbook has
been saved.

## The format

`bento/dash` version 1. Additive and permanent: every future version opens files
this one wrote, and unknown fields survive a round trip. `src/model.ts` is the
description of it. A workbook is `sheets`, `views` (dashboards) and a `story`,
and a sheet is one of three kinds:

| `kind` | In the app | What it is |
|---|---|---|
| `canvas` | Spreadsheet | cells by address (`A1`), as in Excel; a dataset can be placed on it as a table |
| `table` | Dataset | columns with a type, rows with an identity; grid, board, calendar, gallery and form are views of it |
| `pivot` | Pivot | a description of what to group and add up; the numbers are never stored |

- **Values worked out are not stored as if they were typed.** A formula column, a
  pivot, a rollup and a total are calculated when the file is opened.
- **A column is stored as one block**, with a dictionary where values repeat. Row
  ids are ranges, so that a row nobody touched costs nothing.
- **An error is never a number.** What cannot be calculated shows an error.

## Where things are

| Files | What they own |
|---|---|
| `src/model.ts`, `store.ts`, `validate.ts`, `derived.ts` | the format, every change with its undo, and what is refused or repaired on opening |
| `src/grid.ts`, `gridmenu.ts`, `rowcol.ts`, `tabs.ts` | the sheet on the screen |
| `src/formula.ts`, `cellformula.ts`, `calc.ts`, `finmath.ts`, `xlrules.ts` | the formula language, cells and columns, and Excel's own rules |
| `src/gridshift.ts`, `cellmove.ts`, `addresses.ts` | what holds an address, and how it follows rows, columns and cut cells |
| `src/pivot.ts`, `pivotcells.ts`, `chart.ts`, `sheetchart.ts`, `condfmt.ts`, `sql.ts` | pivots, charts, conditional formats, queries |
| `src/dashboard.ts`, `story.ts` | dashboards and stories |
| `src/import.ts`, `xlsx.ts`, `xlsxlive.ts`, `excelsafe.ts`, `excellist.ts` | CSV and Excel in and out, and the list of what does not come along |
| `src/sync/` | live sessions: dash's own merge rules (`docs/dash-collab.md`) over the kernel's transport |
| `src/i18n/` | one catalogue per language; `packed.ts` is generated and is what ships |

Correctness here is arithmetic, not rendering: a change to a formula, a pivot or
the merge needs cases with known answers, not a screenshot. The checks are
`scripts/test-dash-*`; `node scripts/check.mjs --affected` runs the ones that a
change reaches.

## Platform guarantees this app honours

- **Splice contract.** `#bento-doc` stays plain text with a stable id, and the file
  survives being parsed and saved again (`scripts/shell-gate.mjs`).
- **No network needed to open, edit, read or save.** Two things use it when it is
  there: the update check of a saved workbook, which can be turned off, and the
  live session, which a workbook joins only after somebody shared it. Offline
  mode (the bento/dash mark, then Settings) stops both.
- **Untrusted documents.** Whatever comes from a file, a paste or a colleague is
  shown as text.
- **Nine languages**, all inside the file; `scripts/test-dash-i18n.ts` fails on a
  sentence that has no translation.

## Not built yet

- Find on spreadsheets; pictures in cells; links to other workbooks.
- Pivots as pivots in Excel files: they go out as the values they show.
- The reason of an error, shown at its cell (the engine knows it, in English), and SQL
  messages in other languages.
- Function names and separators of other languages in formulas; attachments.
- Language packs beyond the nine (`packs: false` in `scripts/apps.mjs`).
