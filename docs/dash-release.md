# bento/dash: what is left before the first release

As of 28 December 2026, for version 0.3.0, the first that will be published. The
list of August is done but for the points below; it is in this file's history.

## Before cutting

1. **Merge the preparation** (`claude/dash-release-prep`: Find on spreadsheets, and this). #1391
   is in `main` since 28 December.
2. **A person tries the list below.** Nothing here has been opened in Excel, Safari,
   Firefox or on a phone, and no live session has run over the real relay.
3. **Fill in the date** of `## [0.3.0]` in `dash/CHANGELOG.md`. The notes ride in the
   signed manifest and cannot be corrected for a version.
4. **Texts outside dash**: `claude/dash-release-texts` has the lines for the README, the
   notices, `docs/security.md` and `docs/RELEASING.md`. They say that dash is out, so
   they are merged after the release. The pages of the site wait for launch day.
5. **The release check** (`node scripts/sweep.mjs --release dash <commit>`). The
   previous release tag it compares with is `dash-v0.2.0`, which was never published.
   Rehearsed on 28 December, before the last repairs: 292 of 294 steps. Two of 4,000 random lives
   ended apart (`test-dash-sync-apart.ts`, 1465 and 3902); that is mended, and what longer runs found. One notice rig of
   the kernel's hung now and then. To be run once more on the commit that is released.

## Known, and not in the way

- **Sync, what is typed while somebody else, who has not heard of it, takes something back or puts something back.** It stays (docs/dash-collab.md §6.9g). Two cases are left. Its
  writer closes the file before the others hear, somebody covers it, and that file is never opened again. Or it stood in a row or a column that was deleted when its writer closed. In
  3,200 random lives, 4 lose a value because its writer never comes back, and 7 by the second (727 of the 3,200 lost one before).
- **Two people type in the same cell at the same moment, or while one of them is away.** One value stands, the same for both, and it is not always the later one: no clock is asked. The other person is told what they had
  written, and can put it back with one click. For cells of a spreadsheet and names of columns only while that window is open.
- **An earlier version put back while others are away.** Whoever wrote in the same place unheard is told, but for two cases. They hear of it by a state of the room alone, which knows both values (63 of 50,000
  random lives that put versions back all the time). Or several people take several steps around it: a version put back and undone, then another one, each unheard of the other (36 of 50,000). After 0.3.0: `VERS=0.05 STEPS=140 SEED_ONLY=…` with 900020058, 900040648, 900080480,
  900140470, 900160066, 900200122, 900220017, 900260174, 900280414 in `test-dash-sync-apart.ts --lives`.
- **Sharing stopped, and the state does not fit into the file** (16 MB): what is typed then reaches nobody once the file has been closed. The notice about the full file does not say that.
- **Sharing stopped, and “Go live” pressed without a connection,** then saved and closed: if the room has gone by the time it is live, who wrote in the same place is not told.
- **A history of changes over 16 MB** (hundreds of thousands of rows written or brought back; a lookup or a rollup in a table of 100,000 rows brings it nearer, about 6 MB for the first) is not in the file any more. What nobody else has yet still is. The person is told once, and to save a new workbook and share that: whoever opens the file later may see something else than the others.
- **Links, undone in a large column:** making 100,000 rows links takes about two seconds, taking that back 1.4.
- **Sync, when “Convert to range” is used on a dataset's own tab while people are apart** (the one act that puts something else under its
  id): copies can then know different things about it, one random life in four. In 4,000 of them (`CONVERT=1`) none differed in
  what is shown.
- **Sync, a value that nobody has any more.** Two people type in the same cell of a column that a third has deleted, and the
  one who typed last closes the window: what is in a deleted column is in no file and not in the room, so that value is gone. When a
  fourth, who has not heard of the delete, puts the column in again (by giving it another type), one window can show the older of
  the two values in that cell and another none. It stays so until somebody writes in the cell, and that is what helps. One random
  life in 300,000; `test-dash-sync-apart.ts` knows it by its cause and counts it apart.
- **Sync, a name in the place of a link.** A record is deleted at the very moment somebody links to it, brought back and renamed (or another column
  gives the names by then), and
  meanwhile somebody else has made that link column a plain one. The cell then says the old name for some and the new one for others,
  until somebody writes in it: a file that was saved while the record was deleted has not got the name, as nothing that is deleted is
  in a file. And: names made links, the table they link to deleted, while a colleague makes the column plain: those names are gone.
- **Sync, the place of a column.** One person moves columns, another deletes one, and both undo: the column comes back, with everything in
  it, and may stand one place further than it did. It is the same for everybody. One in 16,000 random runs of two who take turns.
- **Sync, two copies merged without their edits.** A window that comes back takes the room's state and makes its own edits again on it, and all is
  as if everybody had heard every edit. Only where the edits are gone (a file with no state of its own, a room that expired) two states are merged,
  and there the later of two inserts of a column wins with all that it says. A change of type and its undo are inserts too, so: two people
  make the same column of numbers text, each takes it back, and it can stay text; or one makes a column links and takes that back while the other
  makes it text and renames it, and the new name and type are gone. No value is lost, and it is the same for everybody.
- **Sync, a type taken back after others changed the column too.** Three ways, all rare, and in all of them everybody sees the same. A column of text whose
  type dash guessed: one makes it numbers, another deletes it, both undo: the numbers in it stand as numbers in a column of text. A column of texts with `007` that
  two people make percents, numbers and choices, and all of it taken back: it can stay a column of numbers, with `007` marked in it. And in a column of text
  that holds a real number (dash makes none, a file from elsewhere can) a typed `007` is 7 after somebody has made the column money and undone that.
- **A dash file that was shared before 0.3.0** is to be saved once and shared anew. (There was no release before it: this is for own tries.) If a number stood as a
  text in it, it is a number when the file is opened, the state of the room that the file keeps no longer fits it, and edits that were not sent yet are lost.
- **A range of numbers with a few texts in it** (`02134` between 2 and 3), made a dataset: with fewer than nine numbers in ten the column is one of text, and a
  sum that said 5 on the spreadsheet has nothing to add in the dataset. The list says that the column came in as text.
- **More digits than a number holds,** about 16: plain ones stay the text they are, but written as an amount (`12,345,678,901,234,567,890`, `$…`, in brackets) or with that many decimals
  they are rounded without a word, as in Excel, and so are plain ones that stand as text in a column whose type somebody chooses anew (an undo gives them back).
- **A percent with many decimals** that is changed in the editor and changed back can end with another last digit (33.33333333333333% for a third).
- **`+41446333830` typed or pasted into a column that is one of numbers** is 41446333830, as `007` there is 7.
- **`2024-13-45` in a .csv** comes in among dates as it is written, and nothing is said.
- **The first release cannot try the update path**: there is nothing to update from.
  Try it on the second, with a saved file of the first.
- **No language packs** (`packs: false`). The nine languages are complete and inside
  the file. If packs come, the channel for them has to be in a release before them.
- **`releaseFileHandle()` is missing in the kernel** (`kernel/src/save.ts`). Four places
  in dash pass `null as never` to `adoptFileHandle` instead. It works; the
  name belongs in the kernel.
- **The reason of an error is not shown** at its cell; the engine has one, in English. SQL
  messages are English in every language.
- **Find does not search pivots**, and says so; `*` and `?` stand for themselves.
- **An iPhone held sideways leaves a margin**, and that is right for now: the shared packer leaves
  `viewport-fit=cover` out. With it the row numbers, the name box, "New sheet" and the tab menu lie under the
  notch; only the top bar keeps clear of it by itself. To be changed when the grid, tabs and panels do too.
- Four rules in `panels.css` style nothing (`.dp-left`, `.dp-sheet`, `.dp-add`, `.dp-icon`).

For after 0.3.0:

- First: ONE step that puts in or deletes rows and changes the type of a column of the same table gives values to the wrong rows (`retyped` in `sync/crdt.ts` takes the rows from
  before the step, it seems). No place in the app makes such a step; a script could.
- First: when two copies are merged by their states alone, a new name and a new type of a column can be lost to a colleague's change of type that was
  taken back (above, “merged without their edits”). It is something a person did that is gone without a word.
- With that, the edits that go out twice after the last act, by the two ways that stand side by side: life 32136 of `test-dash-rest.ts` says 169 where 150 are expected. Then none may say more than three for each person and place again.
- Also first: what somebody typed in a row that was deleted and brought back meanwhile (the first of the known limits above). To begin with the
  notice in the two silent cases; then their own window writes it again. For that the edit that puts a row back has to say what its author had heard (`hv`),
  as that of a column does.
- A text made choices and text again by somebody (not undone) loses repeated phrases. A long text read back as text should be as it was typed.
- Before a column becomes a lookup or a rollup, the form should say that its own values are put away until that is undone, and that another kind chosen instead leaves the column empty.
- A text like `2024-03-01 14:00, x` is made the date 2024-03-01 by the type "date", without a word about the rest. It should be left as it is and counted among what cannot be read.
- The lives with versions of 30 December (50,000 from 960,000,000, `VERS=0.05 --lives`) in which a typed value is gone and that nobody has taken apart yet; no copies differ in any of them. `STEPS=140 SEED_ONLY=…`:
  960010284, 960010464, 960020777, 960041109, 960041217, 960050218, 960050247, 960051082, 960081089, 960081143, 960100480, 960110142, 960111107,
  960130407, 960131158, 960140817, 960141011, 960160071, 960161050, 960190556, 960190860, 960191206, 960200637, 960201078, 960220933, 960280968,
  960290303.
  `STEPS=70`: 960120343, 960241348. Known by its cause is only 960051082 (a date read out of a longer text, above).
- A version that was put back and undone by somebody else, and whose value a third person passes on without having heard of the undo: a value typed before it is gone (`VERS=0.05 STEPS=140 SEED_ONLY=960071102`, 1 of 50,000 lives with versions).
- A version put back from a file that was opened again after a row of a spreadsheet had been deleted: what somebody had typed in that row comes back with it, also where the version had an empty cell. Everybody sees the same.
- A link made plain text goes on showing the name of a record that is deleted afterwards, the same in every copy, where the rig expects an empty cell (1 of 20,000 random lives, `SEED_ONLY=142903141224 STEPS=140`; also before 30 December).
- Somebody types in the very moment in which another person, whose sharing was stopped, goes live again, and that person then writes over it on purpose: a notice too many (about 3 in 100 of just that case). Nothing is lost.
- What is beneath a lookup is written cell by cell in the state: 100,000 rows of short text with one lookup make a file of 10 MB instead of 4.4, with two 13 MB. A packed form would do.
- "Text to columns" in a shared dataset: the values reach everybody, the record of how they were made (`steps`) stays with whoever split. A table on a spreadsheet then grows by typing below it for the others and not for them.
- A notice about a link says the number of the record and not its name (`yours`, `theirs` in `clash.ts`; `said` in `crdt.ts`).
- Two more places compare a link's numbers with a text by their bare words, and so may leave out a notice: `applyCell` (a column that is put in again) and `notThere`, both in `sync/crdt.ts`.
- A quiet mark at a cell whose newest value is known to be missing and that nobody can give, the same for all.
- A percent or a duration made text should be what the cell showed (`12%`, `1:30`), by the reader's locale; it is `0.12` and the number of
  seconds now. Both together: text is read back the right way since 0.3.0, so nothing is lost by it.
- `31/12/2024` typed in a date column stays text without a word. It should say so at the cell.
- `1,200.50` made choices becomes two, `1` and `200.50`. A text that reads as one number should be one choice.
- Numbers made stars stay as they are, also 1200.5 or -3, though stars go from 1 to 5. It should be refused, or said.
- `1:30:00`, `90m` or `60` as text, made a duration, is refused (and it says why), though a duration column reads each of them when it is typed.
- A CSV column with some percents among other numbers: a line in the list after the import that 12% came in as 0.12. (In the changelog until then.)
- An undo that cannot be carried out says why and stays, and what was done before it cannot be undone either. After the second try it
  should be possible to go past it, saying so.
- A column of percents that dash guessed, made checkboxes: 1 stays the number 1 beside 0.12 and 0.5, which cannot be yes or no. It should be refused, or said.
- In sync, a step that the document refuses at its very start leaves the marks of an undo behind (`local`, the trial before its `try`). Nobody has
  a sequence of acts that gets there; the marks should go there too.

The limits of everyday use are in the changelog; the long list is in the
description of #1391.

## To try by hand

The file is `dash/dist-single/Bento_Dash.bento.html` after `npm run build:single`
in `dash/`. Each takes about two minutes. In a narrow window the buttons at the top
are icons only; point at one and it says its name.

1. **Chrome or Edge, the first look.** Open the file. You see "Pipeline" with 24 deals
   and three tabs below. Change an amount: the total below the column and the tab
   "By region" change. Press Ctrl+S (⌘S), choose a place, close the file and
   open it again: the amount is still there.
2. **Real Excel, out.** On a new spreadsheet type `10`, `20` and `=SUM(A1:A2)`, make A1 bold,
   give A2 a percent format, and make a chart from the three cells. Data
   menu → Export Excel. Open the file in Excel. It opens without an offer to repair it, the sum is a
   formula, and the chart is there.
3. **Real Excel, in.** Take a workbook of your own with several sheets, and drop it on the
   dash window. A list says what did not come along. Compare three totals with Excel.
4. **Real Excel, a pivot.** Select a list on a spreadsheet, press Pivot, export it to
   Excel, open it there. The pivot's sheet has the same numbers and headings.
5. **Safari.** Open the file, type in a cell, press ⌘S: a new copy is downloaded. Open
   the copy: what you typed is there. Scroll the list quickly; nothing stays white.
6. **Firefox.** The same as Safari, with Ctrl+S. Then copy a few cells from another
   program and paste them.
7. **A phone.** Send yourself the file and open it in the browser. Scroll the list, tap a
   cell twice, type, press Enter. Turn the phone sideways: the tabs and the top
   bar can still be reached.
8. **Two computers.** On the first: Share → Invite to edit…, save the copy, send it to the
   second and open it there. Type on both at once, in different cells: each sees the
   other's within a second or two. Undo on one takes back only what was typed
   there. Then cut one computer from the network, type on both, and connect it
   again: both end the same.
9. **A screen reader** (VoiceOver: ⌘F5; NVDA on Windows). Open the file, press Tab until the
   sheet is reached, and use the arrow keys. It says the column, the row and the value.
   Open the Save menu with the keyboard, and leave it with Escape.
10. **Offline.** Click the bento/dash mark at the top left, then Settings, and tick
    Offline mode. Share says that nothing leaves this computer.
    Turn it off again.
