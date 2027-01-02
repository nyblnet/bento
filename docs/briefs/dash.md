# Improvement brief: bento/dash (dash/), the spreadsheet and data app, unreleased, v0.3.0 in development

_Scouted 2026-12-21 by the cloud coordinator from main @ 2fffc69. A starting point, not gospel: verify against the code._

## What it is today

An unreleased one-file workbook. It has a strong engine: sparse "canvas" grid sheets plus columnar typed "table" datasets, about 111 Excel functions with spill, cross-sheet references, pivots with a field editor, 4 chart kinds, conditional formats, validation, comments, find, print, xlsx import/export, CSV, Story, dashboards, an E2EE CRDT sync engine and 8 locales. Its surface still lags: two sheet kinds you must choose between, no placed-table UI, no Airtable layer in the UI, no merged cells, no peer cursors and no command palette.

## Maturity

Not released. The README says "construction site, not a product". There is a release-registry entry in scripts/apps.mjs but nothing has been published. About 50k lines of TS in dash/src (grid.ts 4.2k, main.ts 3.1k, xlsx.ts 2.8k, formula.ts 2k, sql.ts 1.9k, cellformula.ts 1.8k), plus sync/ (crdt 3k, online, session). Roughly 85 node rigs run in .github/actions/validate-dash and 13 browser rigs in .github/checks/ci-dash.yml (chrome, firstrun, gestures, entry parse, dates, fields, panel-context, pivot/chart, colours, attrs, gate, sealed, release pins).

What works end to end today:
- Windowed grid at 100k+ rows with typed column headers, sort and filter on an order vector, freeze, fill handle, paste-special and point-mode references.
- The spreadsheet ("canvas") kind: unbounded cells, typed entry parsing (%, currency, dates), cell formats (bold, italic, underline, borders, wrap, colours) via the properties panel, and spill (TRANSPOSE, range arithmetic).
- Datasets: column formulas, a totals row and provenance steps.
- Pivots, charts (bar, line, pie, scatter only) with an editor, conditional formats, data validation, comments, find/replace, print, and xlsx in/out with findings for anything dropped.
- Dashboards and Story (step-through data narrative); a 3D view behind a dev flag.
- Save/splice, autosave/recovery, version history, password sealing and Share/Go live collab mounted. Presence carries the sheet only, not the cell.
- About/update check, a phone fold with the ⋯ menu, and 8 compiled locales (977-line catalogs against slides' 1322; no pack channel).

Model and formula code exists without UI:
- placement.ts, placedsource.ts and structured.ts handle placed tables and Sales[Amount] refs, but grid.ts does not render placed tables.
- sql.ts compiles SQL to steps but is reachable only through window.bento.sql.
- tabs.ts:1216 still asks "Dataset or Spreadsheet?" on ＋.
- xlsx merged cells are dropped, with a finding.

## Leader to beat

Microsoft Excel is the power and format standard. Google Sheets is the collaboration-default incumbent next to it.

## Disruptor to beat

Airtable is the one to beat. It is the proven challenger that turned spreadsheets into relational apps (linked records, typed fields, views, forms, record cards), and the maintainer's stated direction (docs/dash-unified.md) is "replace Excel, and do everything Airtable does, and better". Runners-up to borrow from: Grist (open-source, relational, Python formulas, self-hostable, the closest to Bento structurally), Quadratic (Python/SQL/JS in cells on a WebGL canvas, AI) and Rows (AI analyst, integrations, publish-as-page).

## Leader's strengths

- Excel: a deep formula language (dynamic arrays FILTER/SORT/UNIQUE/SEQUENCE, XLOOKUP/XMATCH, LET, LAMBDA plus named LAMBDAs, TEXTSPLIT, HSTACK/VSTACK) and in-cell function autocomplete with argument tooltips
- Excel: Format as Table (Ctrl+T) with structured refs, banded rows, totals row and calculated columns
- Excel: PivotTables, plus dozens of chart types (column/stacked/area/combo/waterfall/donut), sparklines and conditional formatting with icon sets and data bars
- Excel: keyboard muscle memory (Ctrl+arrows, F2, F4 absolute toggle, Ctrl+D/R, Alt shortcuts), fill handle series and Flash Fill
- Excel: presentation formatting (merged cells, borders, number formats, print areas and page layout)
- Excel: What-If tools (Goal Seek, data tables, Solver), Power Query and the universal .xlsx interchange
- Sheets: zero-install real-time multiplayer with live coloured cursors/selections, @mention comments, version history and one share link
- Sheets: QUERY, IMPORTRANGE, smart chips, named functions, tables, Explore/Gemini, and free with every Google account

## Disruptor's strengths

- Linked records between tables with lookups and rollups: a relational base that non-programmers can build
- Rich field types: single/multi select chips, attachments with thumbnails, checkbox, rating stars, URL/email/phone, duration, user/collaborator, created/modified time
- Many views of the same rows (grid, kanban, calendar, gallery, timeline/gantt, form), each with its own saved filter, sort, group and hidden fields
- The expanded record card: every field, linked records and comments for one row in a panel
- Forms anyone can fill without an account, landing as rows
- Interfaces (app-like dashboards) and automations; friendly onboarding and templates
- Grist and Quadratic add: Python formulas, SQL over the grid, and AI-assisted analysis in the cell

## Bento's structural edge

- The whole workbook, engine and editor are one HTML file. You can email it or put it on a USB stick and it opens and edits offline from file:// with no account. Sheets and Airtable cannot open without a server and a login, and Excel needs an installed app or a 365 account.
- Excel's grid and Airtable's relational tables live in ONE file with one formula language (A1 plus structured refs), and round-trip natively to .xlsx as ListObjects with calculated columns. Airtable cannot export a real spreadsheet, and Excel has no linked records.
- End-to-end-encrypted collaboration over a relay that never sees the data, plus password-sealed files with no plaintext recovery or preview leaks. Airtable and Google read every cell.
- Forms can live inside the file: a sender emails a fill-in workbook (or uses the relay's signed writes) and submissions merge as rows, with no SaaS form backend and no recipient account.
- Signed self-updates. A file someone received a year ago can update its own engine without losing data, and the format is additive forever.
- SQL over the workbook with no server. sql.ts compiles to live step pipelines, so a query result stays live rather than becoming a stale copy. DuckDB-WASM cannot even load from file://, and Excel and Airtable have no SQL.
- Story mode: a workbook that presents its own data narrative using slides-grade animation (kernel anim). Excel, Sheets and Airtable have no equivalent.
- Provenance steps: an import or a derived table records where its rows came from and can be replayed, unlike Excel's opaque pasted values.
- Columnar engine: 10M-row group-by in about 11.5ms locally. Airtable caps bases at 50–500k rows and Sheets at 10M cells with sluggish recalc.

## Gaps vs bento/slides

- No command palette. Slides has ⌘K in slides/src/editor/commands.ts and mail adds one in #1140. dash has a huge surface (pivot, chart, story, SQL, dashboards, validation, condfmt) buried in menus.
- Collab presence is thin. PresenceInfo in dash/src/sync/session.ts carries only {name,color,sheet}: no live peer cell cursors or selection rectangles in the grid, no presence toasts (slides editor/presencetoasts.ts) and no follow mode (slides follow.ts).
- No bento/id identity. dash does not import kernel/src/identity, and comment and presence names come from localStorage 'bento-author'. It also has no returngate and no kernel tips/hints (slides editor/hints.ts, kernel/src/tips.ts).
- i18n is incomplete next to slides. There is no language-pack channel (packs:false in scripts/apps.mjs; slides has 22 packs), and the catalogs have 977 lines against 1322.
- The starter does not show the product. dash/src/starter.ts is two small sheets (Pipeline dataset plus Scratch). Slides' starterdeck.ts is a crafted showcase that teaches every feature, and docs/dash-unified.md step 5 asks for the same.
- Not released. Slides ships signed releases and the update path is proven; dash has never cut dash-v0.3.0.
- Story lacks slides' presenting polish: no audience window or presenter view (slides #1160 and present.ts/audience.ts), and no speaker notes per story step.
- No assistant counterpart to slides #532, and no in-cell formula autocomplete (fnpicker.ts is a modal dialog only).
- Charts are limited to bar, line, pie and scatter (kernel/src/charts.ts). There are no stacked, area, combo, donut or sparkline charts, while slides' chart morphs make charts a showcase.
- Inspector and chrome are catching up through open PRs. #1149 adds a format strip and icon-only insert tools; #1135 adds right-click menus. Dash has no layers/inspector-grade panel rhythm for charts and dashboards like slides' editor/inspector.

## Top gaps, ranked

- 1. Draw placed tables inside a grid (dash-unified build-order step 2, the keystone). placement.ts, placedsource.ts and structured.ts already resolve TableSheet.placed and Sales[Amount] refs, but grid.ts never renders them. Paint the header row, banded rows, type chips, totals row and a table outline/name tab at (r,c) on the host canvas sheet, with hidden-under cells kept. Rig: a node rig on a mounted Grid plus a browser row measuring geometry with getBoundingClientRect.
- 2. Land Format as table / Convert to range plus ⌘T. Rebase PR #805 (branch dash-tableize, based on dash-structured-refs, touches the old .github/workflows/ci.yml, so move its rig into validate-dash) onto the new grid rendering. Wire it into the grid right-click menu from #1135 and Insert ▸ Table.
- 3. Replace the ＋ 'Dataset or Spreadsheet?' chooser (dash/src/tabs.ts:1216) with ＋ = a new grid. Make Insert ▸ Table the way to get a table, and show an old unplaced Dataset as 'a sheet holding one table'. This needs a firstrun/chrome browser rig update.
- 4. Airtable layer, part 1: rebase PR #811 (dash-links, DIRTY: link/lookup/rollup data model, kind beside base type, links.ts) and ship cell UI for it. Add a link picker with record chips, lookup/rollup display, a field-kind menu in the column ▾, plus multi-select chips, rating stars, url/email/phone as links and duration h:mm:ss. Keep the old-shell round-trip rig.
- 5. Record card: Space or an expand icon on a row opens Airtable's expanded record (every field, linked records both ways, the row's comments from comments.ts) as a side panel, editable and undoable as one patch.
- 6. Airtable layer, part 2: rebase PR #813 (dash-table-views, DIRTY: views.ts data layer) and add a view switcher on the table header. Kanban comes first (drag a card writes the `by` column through moveCard), then calendar, then gallery (attachment covers). Saved grid views carry filter, sort, group and hidden columns.
- 7. Live peer presence in the grid. Extend PresenceInfo in dash/src/sync/session.ts additively with the cursor cell/selection (rid+colId on tables, A1 on canvas). Draw coloured selection rectangles with name flags in grid.ts and add presence toasts and click-to-follow, porting slides/src/editor/presencetoasts.ts and slides/src/follow.ts. Add a convergence/no-document-write rig, because presence must never enter the doc.
- 8. Command palette (⌘K / ⌘⇧P) over every dash action (format, insert pivot/chart/story/table, sort/filter, freeze, export xlsx/csv, SQL, go live), searchable in every locale. Port the slides/src/editor/commands.ts pattern and align with mail #1140.
- 9. In-cell formula autocomplete and argument hints. As you type `=XL` show a function dropdown from fnsig.ts and the current-argument tooltip (Excel/Sheets parity). Also add F4 to cycle $ absolute refs in edit mode, and colour-coded reference highlighting of ranges on the grid while editing.
- 10. Formula language after #1145, in separate PRs: LET and LAMBDA with named LAMBDAs in defined names; TEXTSPLIT/TEXTBEFORE/TEXTAFTER, HSTACK/VSTACK/TAKE/DROP/CHOOSECOLS/WRAPROWS; RAND/RANDBETWEEN and OFFSET/INDIRECT on a freeze-at-commit volatile mechanism; empty arguments (SEQUENCE(3,,5)); import `_xlfn.` calls live instead of frozen. Use Excel-computed expectations in test-dash-functions.ts and test-dash-spill.ts.
- 11. A SQL query surface. sql.ts (1.9k lines) compiles SQL to live step pipelines but has no UI beyond window.bento.sql. Add a Query sheet/panel: a SQL editor with column-name completion, results as a live derived table (`from` plus steps) and 'Paste as steps'. This beats Excel, Sheets and Airtable outright, and matches Quadratic without a server.
- 12. Merged cells: an additive `merges` on CanvasSheet; render, select-as-one and Merge & centre in the format strip. Import xlsx mergeCell instead of dropping it (dash/src/xlsx.ts:1617 currently only emits a finding) and export it back. This is the formatting feature Excel users notice first.
- 13. Charts and sparklines: an in-cell SPARKLINE(range, [opts]) rendered as inline SVG (Sheets parity, dash-local). Stacked/area/combo/donut need kernel/src/charts.ts (serialized; see kernel_needs).
- 14. A starter workbook that teaches the unified model (dash-unified step 5), once 1–6 land: a grid with a placed table, a linked table with a rollup, a kanban view, a pivot, a dashboard and a short Story. It must stay small (boot budget) with the starter rig updated.
- 15. Forms as a one-file intake (dash-unified step 4): a table's form view that a recipient fills without an account, with submissions merged as rows via the relay's signed writes or a returned file. Coordinate with form/ PRs #1141/#1142 and the share zone; this ships last.
- 16. Story presenting parity with slides: presenter view with notes per step and an audience window (reuse the patterns of slides #1160 once merged), and keyboard/clicker parity.

## Open PRs in this zone (do not duplicate)

- #1149 dash-format-strip (mergeable, blocked on review): a top-bar format strip (B/I/U, text colour, fill, align/wrap menu, borders, currency/percent/thousands/decimals/clear) and icon-only insert tools. Adds the dx-bar-slim topbar tier, new dash/src/formatstrip.ts, scripts/test-dash-formatstrip.ts and 23 strings in all catalogs. Do not touch topbar.ts or the format strip in parallel.
- #1145 dash-excel-answers (clean): CONCAT over ranges, A:A / 1:1 whole-column refs, typed grouping kept, and FILTER/SORT/UNIQUE/SEQUENCE spill. Also XMATCH, ROW/COLUMN/ROWS/COLUMNS, PI/NA/ISERR/MROUND and dotted names (STDEV.S etc.). Touches a1.ts, formula.ts, cellformula.ts, fnsig.ts, promote.ts and validate.ts. It explicitly leaves out RAND/RANDBETWEEN, LET/LAMBDA/OFFSET/INDIRECT, empty args and `_xlfn.` import, so those are free to take but must build on this branch.
- #1135 dash-grid-rows-2 (clean): right-click menus on grid cells and headers (cut/copy/paste, insert/delete rows and columns, fill down, clear, paste special). Shifts cells, sizes, formulas, defined names and placed tables in one patch; new gridshift.ts plus sync/crdt.ts and store.ts changes, with rigs test-dash-gridshift(-sync).ts and test-dash-menu.ts. Do not rebuild a context menu.
- #1168 docs/dash-catalog-discovery: AGENTS.md wording about dash's locale catalog discovery only.
- #805 dash-tableize (stale, Oct; base is dash-structured-refs, not main): Format as table / Convert to range in place (dash/src/tableize.ts, test-dash-tableize.ts). It adds its rig to the old .github/workflows/ci.yml. Rebase it rather than duplicate.
- #811 dash-links (DIRTY, Oct): the data model for linked records, lookups and rollups plus field kinds beside a base type (links.ts, model.ts, format.ts, test-dash-links.ts), with no UI. Rebase it rather than duplicate.
- #813 dash-table-views (DIRTY, Oct): TableSheet.tableViews/view plus a pure views.ts (kanban lanes/moveCard, UTC calendar/moveToDay, gallery, form), with no UI. Rebase it rather than duplicate.
- Adjacent and not in dash/: #1141/#1142 form builder and fill mode (form/ app) are relevant to a future dash form view; #1140 mail command palette is a pattern to align with; #532 slides assistant.

## Kernel/server needs (serialized zone)

- kernel/src/charts.ts: more chart kinds (stacked/100% bar, area, combo bar+line with a secondary axis, donut, waterfall) shared by slides and dash. It has only bar/line/pie/scatter today.
- kernel/src/save.ts: releaseFileHandle(). Dash casts `null as never` into adoptFileHandle at three call sites (see dash/src/dropopen.ts:390 and docs/dash-release.md §1).
- Language-pack channel hooks in kernel save.ts/update.ts so dash can flip packs:true in scripts/apps.mjs and ship slides' 22 extra languages (docs/i18n-packs.md).
- bento/id identity (kernel/src/identity.ts, PR #1154 launching) adopted for dash comment authors and presence names instead of localStorage 'bento-author'.
- Relay/server signed-write intake for non-editor form submissions (server/ and share zone) before a dash form view can accept outside responses.
- If presence moves to the kernel sync session rather than dash/src/sync/session.ts, a shared selection-presence shape (slides and dash each keep their own session today).

## Commands

- cd /home/user/bento/dash && npm ci
- cd /home/user/bento/dash && npm run dev   # vite dev server
- cd /home/user/bento/dash && node_modules/.bin/tsc -b   # typecheck
- cd /home/user/bento/dash && npm run build   # tsc -b && vite build
- cd /home/user/bento/dash && npm run build:single   # -> dash/dist-single/Bento_Dash.bento.html (local build, not a release)
- cd /home/user/bento/dash && npm run build:sealtest   # sealed test doc for the gate/sealed rigs
- cd /home/user/bento && node scripts/shell-gate.mjs dash/dist-single/Bento_Dash.bento.html
- cd /home/user/bento && node scripts/test-dash-formula.ts && node scripts/test-dash-functions.ts && node scripts/test-dash-spill.ts && node scripts/test-dash-cellformula.ts   # engine rigs (node, .ts run directly)
- cd /home/user/bento && node scripts/test-dash-sync.ts && node scripts/test-dash-canvassync.ts   # CRDT convergence
- cd /home/user/bento && node scripts/test-dash-placement.ts && node scripts/test-dash-placed-refs.ts && node scripts/test-dash-structured.ts   # placed tables
- cd /home/user/bento && node scripts/test-dash-xlsx.ts && node scripts/test-dash-i18n.ts
- cd /home/user/bento && PLAYWRIGHT_MODULE=<path>/node_modules/playwright/index.mjs node scripts/test-dash-chrome-browser.mjs   # also -firstrun-, -gestures-, -entryparse-, -dates-, -fields-, -panel-context-, -pivotchart-, -colours-, -attrs-, -gate-, -sealed-browser.mjs (need build:single first; Playwright 1.61.1 installed outside the app)
- cd /home/user/bento && node scripts/check.mjs --affected   # the required quick check (use --dry-run to see the plan)
- cd /home/user/bento && node scripts/check.mjs --red-on-base scripts/test-dash-<rig>.ts   # prove a new rig fails on main

## Docs to read

- /home/user/bento/CLAUDE.md
- /home/user/bento/AGENTS.md
- /home/user/bento/docs/PLATFORM.md
- /home/user/bento/docs/PARALLEL-WORK.md
- /home/user/bento/docs/DECISIONS.md (grep 'dash')
- /home/user/bento/dash/README.md
- /home/user/bento/dash/CHANGELOG.md
- /home/user/bento/docs/dash-unified.md (the current direction and build order: placed tables, the Airtable layer, views, forms, starter)
- /home/user/bento/docs/dash-sheet-kinds.md
- /home/user/bento/docs/dash-collab.md
- /home/user/bento/docs/dash-release.md
- /home/user/bento/docs/dash-spreadsheet-review.md
- /home/user/bento/docs/dash-excel-gap.md
- /home/user/bento/docs/dash-polish.md
- /home/user/bento/docs/dash-sql.md
- /home/user/bento/docs/i18n-packs.md
- /home/user/bento/slides/CLAUDE.md (quality bar; see editor/commands.ts, editor/presencetoasts.ts, follow.ts, starterdeck.ts)
- /home/user/bento/.github/checks/ci-dash.yml and /home/user/bento/.github/actions/validate-dash/action.yml
- /home/user/bento/scripts/lib/test-tiers.mjs
