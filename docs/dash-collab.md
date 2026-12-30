# bento/dash collaboration — design, and what it loses

*Design document, August 2026. Status: **engine and rig implemented, and the
rig is green** (`dash/src/sync/crdt.ts`, `scripts/test-dash-sync.ts` — no open
convergence failure, §7); session, transport and People panel implemented but
**not yet mounted by the app** (see "What this
needs from the rest of dash"). Companion to `docs/collab-design.md`, which is
the authoritative spec for the wire protocol, the relay and the key chain —
dash speaks that protocol unchanged. This document covers only what is
different, which is everything below the wire.*

---

## 1. Why slides' engine does not transfer

`slides/src/sync/crdt.ts` is a good CRDT for a deck: a slide has tens of
elements, each element is a small flat object with a globally-ish unique id,
and the whole document fits comfortably in memory twice over. Two of its load-
bearing assumptions are false for a workbook.

**It diffs whole-document snapshots.** Every commit re-serializes the document
and compares it to a shadow copy. `store.ts` already measured what that costs
here — 10 ms per snapshot on a 12.2 MB workbook, most of a frame, paid in the
frame the user starts typing, and 1.19 GB of live strings for a full undo
stack. That is why dash's history is typed inverses rather than snapshots, and
it is why sync cannot be a differ either.

**It keys state per node, and a workbook has a million of them.** Slides
assigns every element a fractional order key and a birth stamp at adopt time.
A 1M-row sheet doing the same would carry ~1M order keys and ~1M stamps — in
memory, and in the FILE, since `collab.sync` is stamped into the saved
document. The entire columnar-plus-dictionary encoding exists to get a cell
down to 4.8 bytes; a sync layer costing 40 bytes a row would undo it.

So dash's engine is built on two rules that slides does not need:

> **Ops are minted from patches, never from a diff.**
> **State is O(edits), never O(rows).** A row nobody has touched costs zero
> bytes. A cell nobody has written costs zero bytes.

The first rule was free, because `store.ts` already predicted it: *"The same
Patch objects are the undo entries, the future CRDT ops and the agent API."*
A `Patch` is a complete, position-independent description of one mutation, and
`setCells` is already keyed by **rid**, not by row position. That is the single
luckiest fact in this design.

---

## 2. Node identity

| node | id | why |
|---|---|---|
| the document | `@doc` | title, meta, theme, measures, names, views |
| a sheet | `s␟<sheetId>` | |
| a column | `c␟<sheetId>␟<colId>` | column ids are **sheet-scoped** (`model.ts` is explicit: two sheets may both call a column `c1`), so a bare id is not identity |
| a row | `r␟<sheetId>␟<rid>` | rids are minted at insert and **never reused** (`rowcol.ts` is emphatic), which is exactly what makes them usable as identity |

`␟` is U+001F. It cannot occur in a sheet or column id: import mints column ids
by slugging headers, and `parseDoc` repairs anything it cannot claim.

This is slides' composite-key lesson applied before it could bite. Slides
shipped v1 keyed by bare element id, discovered that the same id on many slides
is the *core morph idiom*, and had to version the wire format to fix it. dash
composites from commit one.

**A cell is not a node.** A cell is a PROPERTY of its row, keyed by column id:
the register `r␟s1␟7 ⟹ v␟price` is the cell at row 7, column `price`. That
gives per-cell last-writer-wins out of exactly the same (lamport, actor)
register machinery slides uses for `x` and `fill`, with no new algebra and no
per-cell state until somebody writes a cell. Cell *overrides* (the `cells`
overlay) are a second key space on the same node, `o␟price`.

---

## 3. Patches → ops

| store patch | op | granularity |
|---|---|---|
| `setCells` | `cell` (many rids, one column) | **per cell**, LWW by (lamport, actor) |
| `setOverrides` | `ovr` | **per cell**, whole-override-object LWW |
| `insertRows` | `rins` (rids + fractional keys + values) | per row |
| `deleteRows` | `rdel` | per row, tombstone |
| `addColumn` | `ins` (metadata) **+** `cell` (its values) | per column |
| `removeColumn` | `del` | tombstone |
| `reorderColumns` | `ord` per moved column | fractional key |
| `setColumn` | `set` per key | **per property** |
| `setSheetProps` | `set` per key (a `drop` becomes `v` absent) | **per property** |
| `setMeasure` | `set` on `measures.<name>` | **per measure** |
| `setTitle` | `set` on `title` | whole value |
| `applySteps`, `refreshBinding` | — | not expressible; the session ships a state snapshot instead of dropping the edit |

Two details in that table are load-bearing.

`setCells` carries `dictLen`, which truncates a dictionary the edit grew. It is
**stripped** when minting: it is a local undo artefact, and applying it to a
peer would truncate a dictionary of a different length. Values are the wire
format; dictionary indices never travel.

A **column insert carries no values**. Its values follow as an ordinary `cell`
op in the same commit. While a column payload assigned cells, every cell had
two possible owners — the column's payload and the row's — and the rig kept
finding deliveries where two replicas disagreed about a number. One writer per
cell, decided by one register, is worth its cost. That cost is real and stated
in §6.

---

## 4. Row order: a fractional index over rids

Row order is data ("in a spreadsheet, order is data" — `store.ts`), so it needs
a real sequence CRDT, and the cheap ones do not fit. Three designs were tried;
the rig killed two.

1. **`rids` as a whole-value LWW register.** Simple, converges, and silently
   drops one side's rows whenever two people edit structure at once. Rejected:
   this is precisely the class of loss the app exists to refuse.
2. **An RGA whose inserts name an ANCHOR RID**, with deleted anchors resolved
   by walking back to the anchor's own anchor. Position-preserving and cheap —
   and wrong: the walk lands a row ahead of rows that used to sit between the
   anchor and its predecessor, so two replicas that applied the deletes in
   different orders disagreed. Found on seed 16 of a 20-seed run.
3. **A fractional index** (shipped). Every row has an order key; order is
   `sort by (key, rid)`, a pure function of converged state. A neighbour may
   die without moving anything, because the key already sits between the
   survivors — no tombstones, no chains.

The trick that makes it affordable: **most rows never get a key.** A row that
came with the file takes its key from its position in the adopted baseline
sequence (`base`, one run-length list per sheet — 20 bytes for 4200 rows).
Only an INSERTED row stores an explicit key. Cost: O(inserts) + O(sheets).

Minted keys are suffixed with the author's actor id. Two replicas inserting
between the same neighbours compute the same midstring, and with equal keys the
sequence each replica materialises depends on which rows it happened to hold —
it stops being sorted, and every later binary search lands somewhere else (seed
42). The suffix makes every key unique, so the sequence is sorted by
construction everywhere.

---

## 5. Concurrent structural edits

**Two people insert rows at the same place.** Both rows survive, ordered by
(key, rid). Deterministic, and the same on every replica.

**Insert vs delete of the neighbour.** The insert keeps its place; the deleted
row leaves. The fractional key does not care that its neighbour died.

**Delete vs edit of the same row.** Delete wins (standard, predictable, and the
same rule slides ships). The edit's register still advances, so states converge.

**Undo of a row delete** is a fresh insert carrying the row's values, which
resurrects the row by out-stamping its tombstone. Values written by others
during the row's dead window are parked and replay if they out-stamp the
resurrection.

**Two people undo the same row delete.** The higher (lamport, actor) wins, and
its insert decides two separate things: where the row sits (its order key) and
what the row's payload says about each column it NAMES. Both are absolute —
a replica that had already put the row back at the loser's key MOVES it, and
a replica that had already applied the loser's payload takes the winner's.

A column the winning insert does **not** name is untouched by it. The two
undoers' documents need not hold the same columns (one may not have heard of a
column the other has), so an insert can only ever claim what it carried; for
everything else the cell's last writer still stands. Both halves of that rule
were bugs before they were rules — see §7.

**Two people add columns.** Both survive; order by fractional key.

**Column delete vs edits inside it.** Delete wins. See §6.

**Sheet delete vs anything inside it.** Delete wins, coarsely. See §6.

---

## 6. What loses data

This is the section to read twice. Everything here is a **documented
limitation**, not a bug: each one is deterministic (every replica loses the
same thing) and each one is a deliberate trade against a cost named beside it.

### 6.1 A cell override is a whole-object register

`{note, bg, bold, align, color, why, by}` is ONE register. Two people
annotating the same cell — one sets a note, the other a colour — and one of
the two edits is lost silently. Cell VALUES do not have this problem; only the
override overlay does. Fixable later by making the override per-key like
`measures.<name>`, at the cost of more registers per annotated cell.

### 6.2 Deleting a column loses concurrent edits to it

A column's death is final for its values. Writes to it during the delete's
flight are dropped (their registers still advance, so replicas agree); undoing
the delete restores the values **the undoer had**, and nobody else's.

Re-adding the column is a whole-column assignment, so it also out-stamps every
write older than itself, wherever that write is being held — in the document, in
a parked stash entry, or in an op still waiting on the buried column. All three
readers apply the same rule (`resetColumnValues`, `reconcileParked` and
`replayStashRow`); the last of those did not, and that was the seed-307 bug.

The converse is equally load-bearing and cost two more bugs (§7): a write NEWER
than the assignment survives it, and the parked copy is the only record of it
that its own AUTHOR has — every other replica still holds the op itself, queued
on the buried column. So nothing may overwrite a parked entry that outranks it.

This is the one place dash refuses to be clever, deliberately. Cell values live
in the document, not in the sync layer, so a resurrected column could only come
back full if each replica restored what IT happened to hold — and no two
replicas hold the same thing, so they came back different. Every attempt to
reconcile those private copies grew another ordering rule and another rig
failure. Delete-wins is convergent and explicable; "everyone keeps their own
version" is neither.

### 6.3 A deleted sheet goes on living, unseen

It is put away whole (`attic`) and receives what others do in it like any other sheet. Undoing the
delete (op `und`) shows it as it is by then. Whether it is shown is the later of delete and undo.
Until 2026-12-24 the undo put the sheet in AGAIN, as its deleter had seen it, and whatever somebody
else had written meanwhile was gone: every rule about what was newer than that second insert had
an exception, and most of the text lost in this engine was lost there.

Only a sheet that is REPLACED comes with its content (`ins` over a live one: a pivot's new
settings, a dataset converted to a spreadsheet, a tab brought back from an older version, "Start
from scratch"). What others wrote there before they heard is superseded: cells, comments, and what was
kept of its deleted comments. What is newer than the replacement but was heard first waits for it, for
a sheet can be converted, taken back and converted again (`waits`, `wait`). Taking a replacement back is refused, and said,
once somebody else has worked in the new version.

- *Its name taken meanwhile:* it comes back as "Budget (2)". Two people doing both at the same moment
  are told apart as two renames are (§6.9c, rule 6).
- *Two people deleting the last two sheets together:* the one deleted last stays, for everybody
  (`spare`), and who may write says so (`rescue`), or it would go when the other one comes back.
- *Typing in it when that arrives:* the person is told, with the unfinished text, as for rows.
- *On screen it does not exist.* It is not in the document, so nothing calculates, exports, prints,
  searches, counts or lists it, and formulas that name it say `#REF!`. dash has no hidden sheets to
  confuse it with; a build from before this reads no state of version 3 and sees a sheet that is gone.

**Deleted before the workbook was shared** is nobody else's business. When sharing begins, what this
window keeps of deleted rows and sheets is marked (`keepBack`): it serves the undo here, and is in no
file and no message. Undoing such a delete puts the sheet in, for everybody.
**The first share starts from what the workbook shows.** What lies beneath a lookup that was made before, what was typed where a type shows something else now, and the names of measures
and defined names that are gone are this window's own too (`keepBeneath`): the steps know them, and send them if they are taken back. The edits up to the first share go to nobody:
whoever gets the workbook gets its state, as from a file that was closed and opened again (`SyncSession.keepBack`). Whether it was ever shared is asked of its keys (`neverShared`); a second window on
this computer, which goes live with the first, has those of the first share by then and remembers what it had before (`firstTime`).
Rig: `scripts/test-dash-put-away.ts`, a word for each thing that can be put away.

**What was on a deleted sheet leaves no window** (2026-12-25). It is in no file, no invite, no view-only copy and
not in what somebody who joins is sent (`toJSON`, `withoutSheets`). That there was a sheet with that id, and which
rows and columns it had, stays known; its name, cells and comments do not. The windows that were open when it was deleted
keep it, for the undo, also when they take over the room's state (`succeed`). As soon as the delete is delivered the
room gets a new snapshot, which takes the place of the edits that made the sheet.

A copy that has not got it asks (`lacking`, `thin`; the `lack` of a `need` frame): when somebody shows it again, when
the copy connects, and when somebody else comes. Not more than twice each time, since it may be that nobody has the
rest. Who has all of it answers at once. Who may not have all of it waits a moment, and sends its own unless a better one,
or the same, has come; the question says what the asker has (`has`), and who has just that sends nothing. An answer is not
stored in the room unless it is too large for one frame. `less` in a state says what it left out, so a copy that kept an older version of the sheet knows
that it may have missed something. Only sheets that there have been are asked for (`suspect`).

Edits of a deleted sheet leave the room as well: whoever delivers one, or finds one stored there on connecting, sends a new
snapshot (`delivered`, `snapSoon`; one at once, then one for all that come within five seconds).

Whoever shows a sheet again gives the room a new snapshot at once. A window that waits for a sheet of which it has nothing
uploads none, since the room may still hold the edits that made it, until it has asked in vain (`waitsForSheet`). A sheet that a window had
and that is not in the state it takes over stays with it, its formulas in the places of now (`leaving`, `succeed`), and with it
all that is known of it. `KINDS` (crdt.ts) names every kind of state there is and what becomes of it; `withoutSheets` and `succeed` both
go by it, and it does not compile with one missing. (That a kind marked `sheet` is really handled in both, only the rows of the rig can say.) Until version 7 some were forgotten: where a dataset's columns stand (they then
stood by their ids until somebody answered who knew better), which of its rows and columns are deleted, which values are still to be
asked for, edits that wait for a column, and where cells were cut and pasted. What it takes along replaces what this state had noted
of the sheet: that came from making the window's own edits again on a sheet that was not there.

When every sheet is deleted, the one deleted last stays (`spare`). A window that has not got that one shows another until it comes,
asks for it (once more for each who says to have it), and does not say to the others that its own stays (`staying`, `keepOne`), unless
somebody edits something there: what is typed stays.

One thing is not kept: a file leaves out which columns of a deleted sheet were deleted, since a column's id may be made from its name.
If nobody has the sheet any more, copies may know different things about it, and nothing of it shows. When somebody brings it back
with an old file, such a column may be there again for a copy that did not know, until one that does answers its question.

Limits. A room of a workbook too large for a snapshot keeps its edits, a deleted sheet's too. Files saved
before stay as they are until dash saves them again. When everybody who was there at the delete has closed the
workbook, nobody can bring the sheet back. An edit that was never delivered and is on a sheet that is deleted now is
in the file only as a stand-in that names the sheet (`of`); it can be had again only from the window it was made in. When the sheet
turns out to be there after all, whoever opens that file is told that some of what was written is lost. A formula elsewhere that
points to a column of the sheet keeps the column's id, which may be made from its name.
Deleted rows and columns: §6.5.

### 6.4 Undo under collaboration

**A step that cannot be undone whole is not undone at all, and it is said** (2026-12-24). `DashSync.remap`
finds that out before the store writes anything. Undo never does part of a step, never writes over or
takes away what somebody else wrote, and never leaves a wrong number. It is refused when

- somebody else has written over what the step wrote, or over what one of ours after it wrote there
  (`over`: the stamp of ours that was written over, against the first stamp of the step);
- somebody else has written in a tab, a dataset's row or a column that the step would take away;
- a tab it is about is gone, or is another version than it was then (`root`: the insert that put it in
  whole; a version that an undo puts back is what it was before);
- a tab or a column that it moved is gone, or somebody else has moved it; a table made since stands on the lines it would take away;
- a cell of it is in a row or column that is gone, or a patch of it cannot be made any more (`committable`);
- it would put another version of a tab in place, and this window has taken over somebody else's state since
  (a reconnect): what was parked for that version is not known any more.

Three things are not refused. **Of plain values and looks** (typing, paste, fill, clear, format; a step that is
nothing but `setCanvasCells`, `setCells` and `setOverrides`) each cell is a thing of its own: one that somebody else
has changed, or whose row is gone, stays as it is, the other 999 go back, and it is said how many stayed. When
none is left to undo the step is refused. Cells that belong together, as after Remove duplicates or Text to columns,
say so (`whole` on the patch) and go all or none. A row or column of a SPREADSHEET that the step put in and somebody else has
filled, or given a size, stays where it is, the rest goes, and that is said. And what somebody else wrote beside the step stays:
of a cell that one typed in and the other coloured, each half is its own; of the names, each name.
A step that is refused is gone from the undo list, and those before it are asked in the same way. One that the store cannot carry out for
another reason (a word in a column whose old type cannot hold it) says that reason, and stays.
A new name for a tab, a dataset or a column writes no formula (§6.9c, rule 2), so nobody's is written over by one.

**What it puts back goes back to its place** (`beside_`), not to the number it had. A dataset's row has the order key it
had, so it is between the rows it stood between, whichever of them are there; a column too, with each value in its own
row, and what was in rows that are deleted is kept for them (`mintAway`). A tab, or a column, that was moved goes back
behind the one it stood behind; only when somebody else has moved that same one since is it refused. What a colleague
typed in a dataset, a row or a column of one while it was gone goes back with it (`withTyped`), and so does what they did to the
dataset itself: rows and columns put in or deleted, a name, a formula, a type (`typedOn`). A dataset that came back with something of
somebody else's in it is not made a spreadsheet again by "redo", which would leave that out (`grew`): that is refused, as for a row or a column that
came back with somebody else's text. **An edit that arrives after the undo** and was made before it is about what was put back: whoever undid
it makes it again in their own name (`gave`, `returned`), so it is there for everybody. Rows that a table stands on which
somebody has made since are not taken from under it: that is refused.

*It never shrinks a dictionary back.* `setCells`'s inverse carries
`dictLen`, and `applyPatch` honours it by truncating the column's dictionary to
the length the edit found. That is exact for one writer and unsound for two: a
peer's write interns ITS strings into the same dictionary above that watermark,
so the truncation strands them and every cell pointing at one reads back null —
on the undoing replica alone, with no register moving, which is a divergence
rather than a lost undo. `local()` therefore deletes `dictLen` from the patch
before the store sees it. The cost is the orphaned strings, which store.ts
already calls "semantically right and no longer byte-identical"; a live session
had given up byte-identical dictionaries anyway, since two replicas intern in
the order their ops arrive. This was the seed-124 bug.

*Why `committable` is asked at all.* An inverse names rows and columns that may no longer exist. The
local store would apply the patch anyway, as it has no idea what a peer deleted, while every peer's
engine gates it, so the edit would land on exactly one replica.

### 6.5 Copies edited apart

The file of a SHARED workbook carries `collab.sync` (`SavedSync`, origin.ts): the
state, `h`, a hash of the content it describes, and `log`, the edits the relay is
not known to hold. `SyncSession.attach` takes it out of the open document, and
ignores one whose hash or shape is wrong. DECISIONS 2026-12-23 says who carries it.

**Asking for a value, in three sentences** (2026-12-29; the code is held against them, and a mend that does not fit them is the wrong mend).
1. A copy ASKS when it knows which edit stands in a cell and not what that edit wrote, and it names the cell and the stamp of that edit, nothing else (`gaps`, `wants`).
2. Who holds that very edit ANSWERS with what it wrote, an empty cell of a dataset included, and how old that is; who lacks it too, or has something else there, or has the line deleted, says nothing (`give`).
3. The one who asked STOPS at the first answer that has not been taken back since, or when something newer is written there, and else after two times, until somebody else comes (`receive`, `checkGaps`, `SyncSession.want`).

A dataset that nobody has is asked for twice as well, and an edit that others wait for six times. After that there is silence: `test-dash-sync-apart.ts` counts every kind of message over half an hour.

**What was written in deleted rows and columns leaves no window** (2026-12-25), nor in deleted comments, nor on an older
version of a sheet (docs/PLATFORM.md, section 5). It is in no file, no invite and no snapshot (`withoutText`). Of each
such value the state says that there was one, and since which edit (`gaps`: register and stamp). The open window keeps it, for
its undo, also when it takes over the room's state (`succeed`).

An undo sends what its window knows of the lines it brings back. When a line is back and a mark in it is newer than what came with it, the copy
asks (`want`: the registers and their stamps), and who has them gives them (`give`), in the open sheet, parked, or put aside
because the undo was a new insert (`past`). A dataset's row or column is put in anew by an undo, so what is given is
written again by the person who undid it, like any edit that arrives late (`returned`). It is asked twice, and again when somebody else
comes. What is in a line that is still deleted for the one who is asked is given to nobody (`isHere`). When nobody has it, the person who undid it is told which cells they are (`unmet`). A mark wins over nothing: what a copy
has of an older edit stays and is shown.

What still holds such text:
- **the room's edits**, until its next routine snapshot (every 200 edits, or when a sheet is deleted). Deleting rows makes none of its own;
- **a person's own file**, for edits that were not sent yet, in rows and columns (not on deleted sheets);
- files saved before this, until dash saves them again;
- **edits that wait** for a row, a column or a sheet that has not arrived (`pending`). The kernel's apps never write those into a file (`collab.sync.lack`,
  docs/PLATFORM.md); dash does, so nobody has to send them again. When what they wait for turns out to be deleted they go. Known limit: when it never
  comes, because its author never came back, the edit stays in the file.

So one thing can be lost: somebody types in a row at the moment it is deleted, the one who deleted it is cut off before that
arrives, the room makes a snapshot, everybody who had the text closes the workbook, and then the delete is undone.

A view-only copy, a reading copy, a template, an export and a workbook that is not shared never had any, in
the state or in the document (words.ts).

`state.o` is a hash of the document this copy's edits began from. The room's
snapshot is held until the replay is over, and then:

- **same `o`, and our log has every edit the room lacks:** the room's document is
  rebuilt with those edits made again on top (`DashSync.replay`) and takes this
  one's place. The result is what every other copy holds, by the same code.
- **otherwise:** `mergeSnapshot`, register by register, as before. This is a file
  with no state, or a room that expired. Rows are ordered by key when both have the
  same baseline, and by a symmetric interleave when they do not; two copies adopted
  at different points of a file's history can still differ in what neither has a
  register for.

The undelivered edits go to the room as ordinary ops, so somebody who joins later
has them whether or not the workbook is small enough for a snapshot. When the room
lost edits that only a state still tells of, that copy sends its whole snapshot.

### 6.5a Work restored after a crash

The crash backup is a whole workbook with no sync state (every file on this computer
can read that store). `mintDiff` (sync/restore.ts) turns it into edits:

1. The file's own document block is parsed again: not what is on screen, which may be
   the room's by now. The backup must name its hash (`backupOf`).
2. `diffDocs` (docdiff.ts) says what the backup changed, as ordinary patches. A new row
   or tab comes empty and its contents follow as cell edits: the row may have been
   delivered before the crash, and of two inserts of one row only one counts, whole.
   A new tab of more than 5,000 cells goes in whole.
3. A copy that opened that file mints the ops, all with one clock: the file's plus one.
   Their actors are named `000`, two digits of level, and a random part. An op that
   builds on another has a higher level, so among themselves they are in order, and
   they lose a tie to every session's own name. An edit by anybody since wins on every
   copy, in any order. (A clock per level would beat somebody's first edit.) Undo
   restore is minted the same way, at the next levels.
4. The ops are made on a second copy of the file and must give the backup exactly.
   If not, nothing is sent and the backup is offered as a separate workbook.

Limits. Restoring the same backup again after "Undo restore" loses to the undo, which
is later among edits of one clock; the bar names the cells. That needs a second crash
within the 2.5 seconds before the next backup. Thousands of scattered new rows in a
workbook of several hundred thousand cells take many seconds to put back.
A made-up clock moves everybody's by the kernel's rule (`limits.ts`): freely up to 2^52, past that
only within 2^24, and anything further by 2^20. So no edit stops the others. One that was sent on
purpose with a clock further ahead than that keeps the one thing it wrote: who types over it sees what
they typed, and the others go on seeing the made-up one.

They then join the log and go out like any edit. `overlaps` lists what is not on screen
because of a later edit. In a workbook that is not shared the same ops stay in the
window. The rig is `scripts/test-dash-restore.ts`.

Found by it: a newer insert of a row that is already there moved the row and dropped
its overrides, but left older values standing that the insert names, and dropped one
whose column was deleted at that moment (`applyRins`).

### 6.5b An earlier version put back

"Version history…" and "Replace from JSON…" in a shared workbook are EDITS of what is there now (`SyncSession.planVersion`, `restore`; recovery.ts
`versionForAll`), for everybody, and so is taking them back. In place of the content they reached nobody: two people went on in two workbooks, and what was
typed afterwards could stand in another cell for the others.

- What the one who puts it back had HEARD OF is taken back. What a colleague typed that they had not heard of stands by the usual rule, or its writer is
  told (§6.9g). Cells of a column that the version brings back come along with its insert; that insert says what its maker had heard of (`hv`), and
  clash.ts reads it there.
- A cell that the version has just as it is gets no edit.
- A sheet that was deleted and is in the version is shown again as the undo of the delete does it (`und`, §6.3), and then changed where the version differs; so too when
  a version is undone that a sheet went with (`putAwaySheets`). Put in anew over a delete that others hold, copies ended with the columns in another order (4 of 50,000 random lives).
- The first edit has `ver: [name, time of the version | null]`, and with `true` after them the first edit of its undo: whoever hears it is told who did this,
  once in a browser (`bento-dash-versions-told`), of many at once only the last. It decides nothing; a copy that does not know it loses the notice only.
- Who put it back is told of nothing that went by it, also when the room replays those edits.
- An empty cell of the version, in a row that was deleted since with something in it, is said in a second round (`mintDiff`): the row brings back what was last in it.
- Where edits cannot say the version (mintDiff gives null), nothing is changed, and it is offered as a separate workbook.
- A row that was deleted before, comes back afterwards as it last stood: with what the version had in it, also when the version was taken back in between.

### 6.5c Sharing stopped

A file whose sharing was stopped keeps its state, brought up to date, and no edits (`stampInto`): an edit has the text of what was typed and removed again, a
state has not. Opened and live again, the window sees that it knows more than the room (`onlyInState`) and sends its state. Until 2026-12-30 such a file had
nothing, and what was typed while it was stopped reached nobody once the file had been closed. A workbook that nobody ever shared carries none.
A version put back meanwhile is edits too (`onceShared`).
The others hear of all that by a state alone. So that whoever wrote in the same place is told all the same (§6.9g), it says how far its author had heard (`had`), and
which version they put back (`ver`), until they write again. Neither decides anything.
What does not fit into the file (16 MB) is not in it, and then what was typed while it was stopped reaches nobody; the person is told that when it is saved.

### 6.6 Bulk column adds cost one register per cell

Because a column insert carries no values (§3), adding a fully-populated column
mints one cell register per value — a 100k-row column costs ~100k register
entries in the sync state, and in `collab.sync` if the file is saved during the
session. Bulk data arrives through IMPORT in practice, and import creates a
whole SHEET, whose insert carries its rows wholesale for one op.

What many rows have in common is said once in a FILE (`rows`, `runs.ts`, 2026-12-29): which edit stands in the cells of a
column, and which one put rows in or took them out, as runs of rows. `foldRows` writes it, `readState` writes it out again, at
most 1,000,000 cells. In the window, in a snapshot and between copies every cell says it by itself, as before, and a state
that somebody sends with `rows` is refused. 10,000 rows
of four columns brought back by an undo are 0.5 MB and were 2.3; 100,000 are 5 MB, and open in about two seconds.

The session refuses to stamp a sync state larger than `SYNC_STAMP_BUDGET` (16 MB, and 2 MB before that) into the file. Then
the clock goes in, and THE EDITS THAT NOBODY ELSE HAS (`log`), whatever their size: without them the person saw what they had
typed away from the room, and nobody else ever did. Such a copy rejoins as a fresh adopt, which is no whole answer: it knows
what is in the workbook and not since when, so what others deleted or moved meanwhile may stay in it, and its copy and theirs
differ until somebody opens a newer file. (`CUT=0.3 node scripts/test-dash-sync-apart.ts --lives` lets files go without their
state. Taking the room's state whole in place of its own was tried and lost more.) So it must stay rare, and the
person is told, once while the workbook is open (`file-full`): save it as a new workbook and share that one.

### 6.7 Ops too large for the relay

The relay takes 1,900,000 characters in a frame. A sheet insert carries the whole
sheet, and a paste is one op per column, so dash passes that easily.

- `OnlineTransport` sends ONE stored frame at a time and waits for its ack. Edits
  made meanwhile share the next frame, up to 500,000 characters. It keeps to a third
  under the relay's limits (200 frames and 8 MiB in 10 s).
- An op that fits no frame goes in **parts**: `#{"a","id","i","n","pv"}`, a newline,
  and a slice of the UTF-8 bytes of the ordinary frame, encrypted and signed like
  any stored frame. Parts arrive in order, so one that does not continue what is
  held is dropped, and the whole is sent again when somebody lacks it.
- Nobody uploads a snapshot while something is half sent or half received: the
  relay deletes what a snapshot covers, and would delete the first parts.
- A receiver holds unfinished edits from 8 senders, 64 MB each, and gives up on one
  after 3 minutes without a new part.
- One op over 40 MB (`MAX_EDIT`) is not sent. A stand-in with its number is
  (`set modified`, which no copy writes), so later edits are not held back, and its
  author is told. Before this, every later edit from that person was held back.
- A workbook too large for a snapshot has none in the room; the room keeps the ops.

Parts are part of sync version 3, which no release has.

### 6.8 Packed columns do not participate

`enc:'pack'` is an author-chosen archive encoding that `store.ts` refuses to
write into. Row inserts and deletes do not maintain it, so a sheet holding a
packed column should not be edited structurally under collab. Pre-existing in
the store; named here because collab makes it easier to hit.

### 6.9 Rows and columns of a spreadsheet have identities

The file says `B7`. That is a place: a row put in above it makes it another cell. So what
travels and what is kept (`g␟B7` content, `p␟B7` presentation, `w␟C`, `h␟4`, on the sheet's
node; per cell and half, last writer wins) names the row and the column, and each copy works
out the place. `v` and `f` share one register: split, they would show a formula from one copy
beside a number from another.

**The lines** (`sync/lines.ts`). A sheet's first lines are their own numbers and cost nothing.
An insert is a block, "n lines after line X". A deleted line stays in the order, dead; the last
delete and the last undelete of a line are kept, and the later one stands. The order is a tree
(an RGA): after X come the blocks put after X, latest first, then what always followed X. Two
inserts at one spot stay whole, in one order on every copy.

**The ops.** `lin` puts a block in, `lst` takes lines out or brings them back with what was in
them. Any op that names a line of a block carries the block's name in `b` and waits until that
block has arrived. A sync state is still O(edits).

**Where a line is written down.** On the sheet itself, `CanvasSheet.lines`, in every file,
shared or not. Not in `collab.sync`: an unshared file has none, an earlier build drops it, and
past the limit for files (§6.6) it is left out. A field of a sheet that a build does not know is kept by every
build, and no earlier build can move a spreadsheet's rows, so it stays true. It holds no text.
About 40 bytes an insert or delete; rows deleted one after another are one entry.

**It is never shortened.** A copy that was away may name any line there ever was. "Save as new
workbook" starts afresh. 5,000 scattered single deletes: 84 KB, 1 ms each, 0.1 µs to find a cell.

**Addresses in values** (`dash/src/addresses.ts` is the one list; `sync/codec.ts` translates).
Formulas, names, merges, validation, protected ranges, groups, the freeze line, page setup,
charts, placed tables. A reference to a deleted line is `#REF!` and a range shrinks. The text
then no longer says where the range ended, so the state keeps what was cut (`lost`): somebody
else may have put a row inside that end at the same moment. A block remembers the dead lines it
was put beside: a row put in after a delete is outside a range that ended there, as in Excel.
So is the next one put in front of that row, and one in the middle of it: a block takes over
what the lines between it and the dead ones knew.
Where that is mostly what a block near by was put beside, the list begins with `["thatblock.0", 0]`
and says only the rest: 300 rows put in beside a hundred deleted ones are 21 KB, not 540.

**Together:**

- *What is in a deleted row* is parked by everybody who deletes it, all of it, and is what comes back:
  §6.9b has the rules. In a shared workbook this text is in the file's sync state, as typed-over text is.
- *Typing in a row somebody deletes:* the delete stands. The text is parked and comes back when
  the delete is undone; its author is told.
- *Undoing one's own insert that somebody else has filled:* those lines stay, the rest go, and it is said.
- *Undo after somebody else's insert:* an undo step notes which lines its addresses meant
  (`Store.lineKeeper`, `DashSync.remap`).
- *Catching up by a snapshot* (`mergeLines`): a line that is there in the end is never taken out
  on the way. Of every cell the later write is taken, wherever either copy keeps it (`mergeCells`).
  The random runs of `scripts/test-dash-lines.ts` and `test-dash-parked.ts` do this too.
- *A copy whose rows moved with no record of it* (a script wrote the file): one copy has a record
  and the other none, and more of what both hold is at the same place than in the same line. That
  sheet is not merged. The copy that notices keeps its version as a second tab.

**Limits.** Two people writing the merges, validation or protected ranges of one sheet at once
keep one list. References to a DATASET's rows by address (`=Sales!D5`) are rewritten by the
person who inserts and sent as cell writes, as before: a formula typed at that moment by
somebody else is not. A cell pushed past the last row by somebody else's insert is parked.

**A new row brings the deletes along that its author knew of** (`off`, of the lines it was put
beside, others' only). Asking several people for what was missed can bring the row before the
delete; whoever then wrote a total over both would have had it end before the new row, on every
copy and without a sign.

- *A sheet deleted while somebody works in it* (§6.3): its rows, columns and names go on being
  followed, so the formulas that point into it are right when it comes back.
- *A renamed sheet:* a reference that names a sheet travels with the sheet's id, always: the name
  may be on its way to another sheet (§6.9c). Two sheets given ONE name at the same moment are
  "Report" and "Report (2)".

**Hidden lines** (`hid`). Hiding is a word on each line, "hidden" or "shown", and the later one
counts. The file's field is the same one as before (`rowOutline.hidden`), so earlier builds show
the same. A group's edit still writes the whole field, and a word older than that says nothing
any more. A row put in among hidden ones is seen.

**Many at once** (`DashSync.relay`). One insert walks the workbook. Six or more in one message,
merge or scattered delete are made together: everything into identities and out again, in two
passes. The clock of a copy is never behind the clocks in its file's `lines`: a delete made after
opening would otherwise lose to an undo made before.

Rigs: `test-dash-lines.ts` (every value and reference is checked against the names of the row and
column its author saw, not only that copies agree), `test-dash-lines-exact.ts` (edits one
after another, every range against two plain numbers: a new row has no name to be missed by), `test-dash-lines-browser.mjs`,
`test-dash-addresses.ts`, `test-dash-gridshift.ts`, `test-dash-canvassync.ts`.

### 6.9d The age of a value in a dataset

The newest of its own edits and of every insert of its row that named its column; nothing counts that is older than the column or the
sheet as it is. It does not depend on what a copy heard first, or how. `births` and `rnamed` hold the newest insert of a row; what only
another one named has that one's stamp as its register (`bornAgain`, for a state `bornApart`). An older insert that comes late is an
edit of the columns that the newer one did not name. What a file left out has no register but a gap, and is asked for; what stands in
its place is not parked with the row or the column (`notHere`), or it would be taken for the value when the real one comes.

A value is read by the type that its column has, as the change of type reads its values (`readBack`), always from what was typed: `asTyped`
keeps that by cell, with the stamp of the edit, and counts as long as the cell is of that edit. What a column of its own type would
not have so (`001` among numbers) says so (`in`: the type), and stays as it is there.
**A text in the very spelling that a change of type writes is the value that it was made of** (`asWritten` in `value.ts`): `2`, `0.12`, `true`, in a column that is one of
numbers or checkboxes now, whatever its note says (`true` among checkboxes, `5` among numbers; a text `5` among checkboxes or days, or `true` among numbers, may be meant and stays text until somebody changes the type). So it does not matter in what order two people's changes of a type and their undos came, and a note that is wrong
does no harm. It holds from the beginning and without sync: when a workbook is opened (`parseDoc`), and for every step that is made here (`withNumbers`, store.ts). That one looks at the column
as it is at the end of the step, and the numbers are an edit of the same step like any other: undone with it, and heard by everybody. Never made unseen by a patch, and never in the
middle of a step, where a column can still be one of numbers that is one of links by the end. Not in a column of text, choices or links,
and not for another spelling (`007`, `1,200.5`), which may be meant and has its note. A file of a later dash is left as it is.

What is sent again (`returned`) goes out as it was written, with what it said, and never as the column shows it by now.

The three are one record, `Val` (`value.ts`), wherever a value waits or comes from: `inOp` in an edit, `standing` in the document,
`theirs_` in somebody else's, `mine_` just written here, `parkVal` with a deleted row. `readsAs` alone reads one, `putVals` and
`valShown` alone write one into the document. While a column has just got another type from elsewhere (`restored`), what stands in it
is still of the one before, and no note is made from its type.
Among links and choices everything is text, whatever type the column was given at that moment (`typeIn`): a number there would be a
record. A list says itself what it is: numbers are records, text is a choice (`namingOf`); the kind of its column may change in the very
step that writes it. A column that starts or stops to be one of links or choices reads its values again (`rekinded`). Another kind (stars, an
address) reads nothing again. A record has its name in every edit that was made after it was last deleted, in none from before,
and in none while it is deleted (`nameless`, for what is shown and for what leaves the window). A file saved meanwhile lacks it: when the record is back it is
called what it is called then (`nameOf`).
What stands for a value that is missing (`notHere`) is read like the others, but no note is kept of it.

### 6.9g What was typed last stands

Rig: `scripts/lib/dash-typed.ts` keeps outside dash what everybody typed. In the end the newest of it is what the cell shows, or its writer was told. It runs in
`test-dash-value-age.ts`, `test-dash-short-steps.ts` and the lives of `test-dash-sync-apart.ts`.

0. **What nobody changed stands.** A cell of the starting tables that nobody typed in, cleared or deleted, or where all of that was taken back, says in the end what it said, or what the type and
   the kind of its column make of it (`begins` in the same rig). Without this rule a whole column could go empty in every copy, and both other rules were content.
   A lookup and a rollup show nothing of what is in the column, and write nothing: it stays beneath, unseen (`keepsNone` in `value.ts`, `asTyped`), in the saved file too. Whoever takes the kind back sees it
   again, with what others typed or took back meanwhile. Whoever makes another kind of it by choice has an empty column before them, and so it is written (`readOnly_`), until they take that back (`cleared`).
   A lookup that its maker has taken back, or could not as somebody had changed the column since, shows the values under another kind and does not empty them (`tookBack`).
   What somebody types into the emptied column, and takes back after the choice was, comes upon an emptiness that nobody means any more: who had made the choice says the value again (`revive`). A step that was
   made while the column was a lookup knows of a cell only that it showed nothing (`unseen`).
   A value that no edit has, only the file, would be lost where a row and a column that were both deleted cross, when one person puts back the row and another the column. So it is said, as
   old as the file, once both are there again, and not before: by whoever puts the second one back, or by who had put back the first (`layOf`, `layThere`, `layBack`).
1. **A type or a kind says how a column is read, and writes nothing** (`readOnly_`, `mintRead`). It goes out as that word. With it go only the cells that nobody else would read as
   they are at their author: a day in the order of the author's language, and the records of links, which only the author can say. A text among choices is the choices that it says.
2. **Such a value is just newer than what it was made of** (`on`; `just`): its stamp sorts after that one and before every other. So what somebody typed
   meanwhile is newer than it, in every copy, and nobody has to come back to repair it. When it was written is still in the stamp (`whenOf`), for the names of records.
3. **An undo is as old as what it puts back** (`from`) **and says what it takes back** (`back`). What a colleague typed under the value that is taken back shows again (`beneath`). Whoever hears
   later of a value that was taken back, in somebody else's undo or in an old file, reads what stands instead (`withdrawn`, `takeOut`), by itself and at once. Only the writer of a value can take it back. A state and a file say it too, never with a value that was itself taken back. Where somebody
   has typed since they say only that it was (`taken`: which cell, which stamp), and neither what was taken back nor what stood there: whoever comes to need that asks for it, as for any value that is missing (`gaps`), and that the cell is empty is an answer. It is said for rows, columns and datasets that are deleted, too, since somebody who has not heard of the undo may bring them back; of a deleted dataset without the column, whose id may be made from its name (a stamp is of one edit, and that is of one column), also in the edits of it that a file keeps for later (`un`). An undo is remembered as one thing, never cell by cell with a limit of cells (`undone.ts`): each copy forgot others first, and they stayed different. A state says all of them, as rows in runs; of more than 20,000 cells what stands instead is asked for. Whoever answers says how old the value is, and one that was itself taken back is no answer: it is asked for again. Done again it is new. A row that is put back says what is in it as cells, each with its age, as a column does, and never in the insert, which is new: whoever hears of it needs nobody who deleted it to know what was taken back or typed over meanwhile. An undo that finds a colleague's value there, because the one before it brought that back, leaves it. An undo of a value whose row or column is deleted at that moment is refused, and says so: the value is there when the row is back.
   Whether a cell still holds what a step made of it is asked by the whole stamp: a value that the step only read anew has the step in the second part of it, not in its count (`step` in `asTypedNow`, `whose`).
   Asked by the count alone, somebody who took back a type after a colleague had written there and taken that back left the cells as they were, a whole column of them empty.
4. **What I typed, and what somebody who had not heard of it has covered with an older state, my window writes again** (`mine`, `mineAgain`): a row, a column or a dataset that is
   put back, an undo. It says how far its author had heard (`hv`, in a state `knew`). It comes to rest by four rules: only what its own person typed; into what is there by now;
   only over what had not heard of it; never over what another person typed. The person's own file says which cells they typed in, by stamp and without the values, so it holds after closing and opening:
   the latest 2,000, and only where that value still stands. No invitation, no other copy, no state that is sent and no edit says it (`mineOut`; a row for each in `test-dash-sync-apart.ts`).
   That nobody goes on answering is held by `test-dash-rest.ts`: at most three edits for each person and place after the last act of anybody.
5. **A delete stands against a type, a name or a value that somebody gives meanwhile.** They are told, and undoing the delete brings the column back with all of it.
6. **It is told until it has been.** Every delete says how far its author had heard (`hv`): whoever typed something that they had not heard of is told, however long
   ago that was, and the notice stays until it is answered (`tell`, main.ts). What they had heard of is told within two minutes only.
   A state brings a delete without the edit that made it: what this person typed is looked at before and after (`typedThere`, `typedGone`), and it is told if whoever sent the state had not heard of it. What is lost in one way goes together in one notice.
7. **Two write in one place, and neither has heard of the other.** Which value stands is decided by the count of edits, and where that is equal by the names of the two windows: the same in every copy, and no clock is
   asked, as clocks are wrong. So it is not always the one that was written last. The person whose value does not stand is told what they had written and what stands, is shown the place, and can put theirs back, which is an edit
   like any other (`clash.ts`). An edit says whose value it took the place of (`saw`): who had seen it and wrote over it did that on purpose, and nobody is told. The same for emptying a cell, for a paste (one notice) and for the
   name of a column; not where both wrote the same. Of datasets that holds over a saved file; of spreadsheets and names while the window is open. Heard of only by a state that knows both values, it cannot be told apart from a change on purpose, and nobody is told.

What is left: who typed something and never opens their file again, when it was covered by somebody who had not heard; what stood in a row or a column that was deleted when its
writer closed the file (a file holds nothing that is deleted). A name typed among links in another spelling than the record's comes back as the record's name when a colleague makes the column plain.
The older repair (`returned`, `gave`, `handBack`) still carries columns and datasets that are put back, corrections and looks: to do without it, what is put
back would have to stop counting as new, in about thirty places.

### 6.9b What is deleted keeps its text: the rules

Three rounds of repairs in a row each lost text in a new way, because five places wrote cells back
and each had its own idea of what was newer. These rules replace them. **Everything in
`dash/src/sync` that touches a cell of a spreadsheet, its formatting, a column width or a row height
obeys them, and `DashSync.place` is the only function there that decides about one.**

1. **Every value has a stamp, and never gets another one.** It is that of the edit that wrote it; of
   the insert, for what came with a sheet put in whole; `[0,'']` for what was in the file. Content
   and formatting are two values. "Cleared" is a value too. Deleting a line or a sheet, bringing it
   back, saving and merging all MOVE values: none of them writes one.
2. **`place(key, value, stamp)` decides.** Older than what is known for that key: nothing happens.
   The same stamp: it is the same value, taken only by a copy where it is missing. (Two values under
   one stamp, from a damaged file or a hostile peer: the greater of the two as text, for everybody.)
   Newer: taken, and
   its stamp with it. So the order in which copies hear things, and whether by edit or by snapshot,
   cannot matter.
3. **There are two places for a value, and the lines decide which.** Row and column both there: in
   the sheet. One of them deleted, or pushed off the edge: parked (`stash`), under its identity, with
   its stamp. Never both, and what is parked under an older stamp than the known one is nothing.
4. **An undo step brings back lines, not text.** What the store remembers of the deleted cells
   (`restore`, `restoreSizes`) is replaced, before the store writes it, by what is parked for those
   lines: the last thing anybody wrote there. The step's own copy counts only for a cell of which
   nothing is known, and enters as an edit of its own, with a new stamp (`offer`). Nothing is known:
   no register (somebody who cleared it left one), nothing parked, the sheet not put in whole since,
   and the state never left out of a file on the way (`cut`: a register may have gone with it).
   Undoing a REPLACEMENT brings the old version, together with what was parked for it then (`versions`).
5. **So undoing a delete never writes over anything.** An undo of typing is an edit like any other:
   it writes, with a new stamp, or it is refused (§6.4).
6. **A deleted sheet is put away, not taken apart** (§6.3). While the engine works, the sheets that
   are deleted are in the document with the others (`whole`), and no code has to know which are.
7. **When parked text goes:** with "Save as new workbook"; and from the saved file, not from the open
   copy, when the sync state passes its size limit. Nowhere else.
8. **A commit is read one patch at a time,** each against the workbook as the ones before it left it
   (`ahead`), as soon as it moves lines or sheets. Addresses from before a commit and lines from the
   middle of it do not go together.
9. **All of it is in the document before anybody is told of the change** (`Store.runAfter` comes
   before the `doc` event): the calculation, the grid and the save see the cells with their lines.
10. **A snapshot is taken whole or not at all.** What it says is looked at first (`isBook`); if the
    merge fails all the same, the session puts back what was there. Work on lines goes by runs, never
    line by line: a run can say a hundred million.

The check for this is not that copies agree. `scripts/test-dash-parked.ts` keeps a plain map of the
last write to every cell beside the copies, which knows nothing of deleting, and compares every cell
of every copy with it. For one person, undoing everything has to give exactly the start.

**Limits.** A DATASET's rows and columns are older than this and keep their own rules (§6.1–6.2): a row
that is deleted and brought back comes as its deleter saw it, and somebody who catches up by a snapshot
may keep an older value of it (`LATER` in `test-dash-people.ts`; the next piece of work).

### 6.9c What a formula points to: the rules

A formula is text, `=SUM(Data!B2:B5)`, and text cannot say everything: that the range went on to a row
which is deleted at the moment, or that "Data" is a sheet whose name another sheet has now. So:

1. **A reference is a sheet, a row and a column, by identity,** and so is `Sales[Amount]`, and a word in a formula of a
   dataset that names one of its columns (`colnames.ts` says which word means which). It is part of the formula's value and
   obeys §6.9b like the rest of it: same stamp, parked with it, moved with it, never written by a move.
2. **The text is worked out from it,** by one function (`Codec`), from the lines and the sheet names as
   they are. Nothing changes a formula's text because of a move by looking at the text alone. **A new name of a
   tab, a dataset or a column is therefore ONE edit, the name;** the planners' own formulas (`follows`, for a store
   without this engine) are left out of it.
3. **It is worked out again at every step that changes lines or names** (`recut`, `rename`), each step by
   itself, also in the middle of a commit: rows put in, deleted, brought back; a sheet renamed,
   deleted, shown, put in, moved among the tabs. The deleted sheets are worked out like the others.
4. **What the text says in full is not written down twice.** Only where text and identities differ (a
   range cut short, `#REF!`, a name that is somebody else's now) the identities are kept beside it: in
   the engine (`lost`), and in every file, shared or not, in the document's `refs`. They hold no text and
   no value. A run of cells down a column is one entry (`pack.ts`).
5. **The text wins.** With each entry of `refs` goes a hash of the text it stands beside. If the cell
   says anything else, somebody wrote it who does not know of them (a script, an AI edit, an earlier
   build, a JSON put in place): the entry is dropped, and the identities are made anew from what is
   written. They are read when something is first changed, not when the file is opened.
   *Which cells such a text means, when somebody else has put rows in meanwhile:* the positions its
   author saw, where they are known, and otherwise the positions as they are now. Known: every edit in a
   window (it goes by that window's lines, whatever has not arrived there), and what was written into a
   file that still has the `lines` it was saved with. Not known, so as they are now: "Replace from JSON", a
   script in an open window, and a file whose `lines` were taken out or which an earlier build moved rows in.
6. **A name belongs to one sheet, and no two are shown under one** (`apart`). When two people give one name
   at the same moment, the sheet that got it first keeps it, by the stamp of the naming and then by id.
   The next one is "Report (2)": in its tab, in every formula, in the file and in .xlsx. Nobody writes
   that. Every copy works it out from what was asked for (`want`), so there is nothing to fight about, and
   moving a tab changes no name. When the first one is deleted or renamed, the second has the name it was
   given. (One person who gives a name that is taken sees that: "Report (2)" is then written, and is its name for good. A column
   gets a figure, "Amount2", as in Excel. Two columns with one name, made at one moment or brought in: the first of them
   is meant by it, the next is `Total2` in formulas.) A sheet put in whole is named by that. A reference to a deleted sheet says `#REF!`, never another
   sheet's numbers, and reads on when it is back.
7. **A name that no sheet has stays a name** (`LOOSE`), the same for everybody, whatever is called that
   later. A sheet that was renamed or deleted does not have its old name: typed or brought in, that is
   `#REF!`, with the text as it was typed. Only an undo step, and an older version of a sheet that is here,
   mean the sheet that was called that then (`asNow`). It works at once for whoever has such a sheet, and the next edit of a person who has one says,
   as an edit, which sheet it is (`bind`). Until then rows put in there do not move it. The same goes for a word that is
   no column yet. Whoever is typing a formula while a colleague renames means what was called that when they began (`types`),
   in a cell, in the formula bar, in a panel and in a dialog.
   What is written along with that and was there before, the other defined names, the other rules, says the names of now (`mixed`).
   A word means the column of that NAME before one with that id, in a filter and a query too (`colnames.ts`). Where a name cannot be
   written bare (it has brackets, it is `TRUE`, or LET calls something else that), the column's id is, `[price]`, and
   `[#price]` where that is the name of another. What LET or LAMBDA names is that, and `value` in a rule is the column the rule is on, whatever is called that.
8. **Copying makes new references.** Copy, fill, and duplicating a sheet take the text as it stands at
   the target. No identities go along. **Cutting and pasting moves the cells** (`dash/src/cellmove.ts`): what
   points at them is written again where it stands, by the person who moves them. Two things keep that from
   costing anybody else anything. What is written again, and what a cut empties, has a stamp of its own (`at`
   in `cvc`), just newer than the one it is made from and older than any other: what somebody types there at
   the same moment is newer, whatever the clocks say. And the edit that pastes says the move (`mv`, `hv`):
   whoever had written a formula about those cells without having heard of it writes it again (`followed`),
   which is an edit of the same kind. An undo is a move too. The state keeps the last hundred moves (`mvs`), for who
   hears of them that way. A move in more than a thousand pieces is made and not said as one. A formula in one cell of a dataset has the first through the age of its
   value (`from`), and not the second; names, charts and rules are one value each, and the later one stays.
9. **An undo step knows what its text meant** (`prior`): what was known of every place it wrote, at the
   moment before it. It is not guessed from text that looks the same.
10. **One list** (`REFERENCES` in `addresses.ts`) says of every way to write a reference, and of every
    field that can hold one, whether it is kept by identity or by its text, and why.

The checks: `scripts/test-dash-people.ts` makes edits of every kind, with the app's own planners, for one
person (each undo gives exactly the workbook before the step), for several, and in rooms with files and a
relay. `test-dash-addresses.ts` holds the list. In the browser rigs `lib/dash-exact.mjs` compares every
formula on screen with a calculation from nothing after every step.

**Limits.** Undoing "convert to range" does not bring back that a colleague moved a column, changed a colour rule or renamed the tab at that
moment; When the undo is heard of only by a snapshot, what they typed meanwhile is
gone too (they are told, if they typed it within two minutes). A defined name written in a cell of a dataset, while a colleague gives a
column that name, is read as the column by everybody.
A formula that names a tab which a colleague makes, moves rows in or renames at that very
moment keeps the text. By the words, and not by identity: a defined name in a formula (renaming one writes the formulas that say
it), a query (SQL), a dataset's filters and new columns after a grouping or a join, the columns that a union matches, a measure,
and `T!A5`, the fifth row of a dataset whichever that is. What a script changes in the
FILE of a shared workbook is not an edit: it is in that file, the others do not hear of it, and the copies
differ there until somebody writes the cell. A file without its `lines`, joining a room that has put rows
in since it was made, may have them put in twice. A file too full for its deleted tabs forgets, with such a
tab, that it was renamed: when it comes back from another copy, copies can show another NAME for it. Such a file too: a tab that one person
replaces and another deletes at the same moment, shown again later, can hold a cell or a comment more for somebody who
opens an older file. Two windows of an unshared file, each with tabs made and moved in it, can keep the tabs in another order.
`=SUM(Data!A1:Data!A3)` keeps its value and does not calculate after a trip through .xlsx. A dataset brought in before
2026-12-24 with a heading "Constructor" or "Prototype" keeps the id it got, and is not sent to others.

### 6.9e A dataset, by snapshot

A dataset's rows, columns and the dataset itself are put in anew by an undo, by a conversion there and back, and a column by a new type.
Such an insert says all that is in it, at one moment, and most of its values have no stamp of their own. So a copy that catches up by a snapshot takes from it, for all
that was put in anew elsewhere, every value and correction, except what was written here since (`fromBefore`, rows together in one pass). A row that is put in without
naming a column says nothing of that column.

- The rows the dataset began with (`base`) are those of the version that is there. A state of the version before says nothing about them.
- A formula comes with what is known of it: it may name a column that comes with the same snapshot.
- A dataset that is a spreadsheet here by now, and still a dataset there: the rows and columns put in on it wait, as they do when they are heard as edits
  (`waitTable`). In a file they are kept without their text (§6.5), and the text is asked for when it is a dataset again.

- A value that came with its row is as old as the row. What a row holds from before its column was put in again is not in the column, whether the row comes as an edit
  or by a snapshot (`beforeColumn`). A row or a column put in before its dataset was put in again is no news.
- A column is stored as they store it (`raw` or `dict`), or the same value is text on one copy and a number on another.
- What is set on a column of a dataset that is a spreadsheet here is kept for when it is a dataset again. In a file only that there was something is kept (`forGood`),
  as for a deleted row; that a cell was cleared is no text, and stays in the file.
- A column that was computed has no place for values. It gets one with the first value that is written in it, by its author and by everybody who hears of it (`room`).
- A step that changes a column twice (undoing a change of kind) is sent patch by patch, each as the one before left the column (`twice`). What a step writes after a new
  type stands. A step that the store refuses is tried on a copy first, so that nothing of it counts as written.
- Rows that arrive together go in together (`rowsAtOnce`), and rows put in one below the other share out the gap between the two old ones: each used to have a longer key
  than the one before it, and an edit of 20,000 rows was 80 MB.

- **Rows that came back and a column put in anew, by two people who had not heard of each other:** the column's author did not have those rows, so in it they were empty for
  everybody. Whoever of the two sees that writes what was there again, as an edit of now (`handBack`, `again_`): values as the column's type holds them, corrections and formats.
  That goes for a row that comes with a state too (`mergeRows`), and a correction or a format from before the column goes from a row that the other side has not got
  (`fromBefore`), as it does for who hears of the column as an edit.
- A dataset that is put in again says nothing of a row that was deleted then (`withSheet`), nor does a state of the version before of where rows stand.

Known, all rare: a change of a column's type or formula, or a rule, made while a colleague makes a spreadsheet of the dataset and undoes that at once, and heard of by snapshot
only: it can be missing on one copy, or for everybody. A formula that says a name nobody has, and later a column gets that name: the formula means that column from then
on, also when the renaming is undone.

Held by the random runs `dsnap`, `dtwo`, `dthree`, `droom`, `dkind` and `dkind3` in `scripts/test-dash-people.ts`.

### 6.9f A list that is sorted

A cell's identity is its RECORD and its column. A record goes by the name of the row it began in, and until somebody sorts each lies in its own row. So nothing changes for a sheet that nobody sorted, in
its file, its edits or its state (`sync/order.ts`).

- **The order is one value for the sheet** (`srt`, and `lines.o` in the file): for each group of columns its records and the rows they lie in, as runs. The later sort stands, whole. It covers what earlier ones
  left as it was, so neither the state nor the file grows with the number of sorts.
- **What is typed says the record** it was typed for, by the order its author saw. Everything that is kept by cell (registers, stash, text of deleted rows, undo) does the same.
- **Formulas:** a reference to the formula's own row is one to its record (`Own`), whole rows and the range of an Excel array formula too. Any other relative row is a place. After a sort such a place may be the
  row that the formula lies in now, and its text cannot tell the two apart: then it is remembered beside the cell which one was meant (`alike`), as for a reference that a delete cut short, but
  only while the text stays: what is typed there anew means what it says (`unlike`). If a formula in the
  rows that move reads another row, the sort writes cells as before (`planSort`); undo and redo move records all the same, and what the store cannot say in text is written after it (`sortedHere`).
- **A deleted row** takes along the record that its author saw in it: the delete names it (`recs`, `lines.d`) where it is not the one that began there. If somebody sorted at the same moment, that record lies in
  another row and another record in this one. Then the record left without a row takes the row left without a record, in order (`seatsOf`). This is worked out from what is known and is no edit, so it does not matter
  who heard of what first, and an undone delete gives all of it back. If two delete one record, each in another row, two rows went for one record: one comes back, as an edit (`tooMany`, `rowsBack`).
- **A filter's hidden rows** are named by their records in the filtered column. A filter and a sort at the same moment: the same records are hidden.
- **Undo of a sort** is a sort. It is refused when somebody else has sorted since.
- **On the screen** (`onSeats`): an open cell, the text in the bar, the cursor on one cell and a reader's own filter go with their record, and that is said.
- **Hostile values:** an order in which a record has two rows or none is no order; both lists have an end (`readGroups`, `readMeant`), and only cells that there are cost time (`seat`).

Not moved, as before: comments, row heights, rules and merged cells, which belong to places. Held by `scripts/test-dash-sort-people.ts`: every value says for which record it was typed.

### 6.9d What another copy may say

A peer, a relay and a file are untrusted, and an edit is looked at as closely as a whole document
(`sync/check.ts`): what is a sheet, a column, a name; that a field which only edits of their own kind change
(`cells`, `rids`, `kind`, …) is not set as a property; that a dataset has at most five million rows, and
more than 50,000 only where a column has as many values; that a cell's pattern is text (one that was not stopped every page
that drew it, and a file that has one opens without it); that a list of lines names no more than a sheet has. The rules look at the edit alone and never at
what this copy holds, so every copy leaves out the same ones. A field this build does not know passes: it is
a newer build's. One edit that cannot be made takes none of the others along (`onFailed`), and one that is
no edit at all keeps its number and nothing else, also in the file of whoever heard it.

A heading may be any word. The id a column gets from it (`columnId`) is never one that every object has
(`constructor`, `prototype`), because an edit that names those is refused.
Rig: `scripts/test-dash-hostile.ts`.

### 6.9a A dataset override is TWO registers, for the same reason

`kind:'table'` cell overrides split exactly as §6.9 splits spreadsheet cells:
`o␟<col>` carries the override's CONTENT (`v`, `was`, `f`, `xlsxF`, `froze`,
and the provenance `by`/`at`/`why`/`againstHash`) and `q␟<col>` carries its
PRESENTATION (`format`, `note`, and model.ts's `APPEARANCE_FIELDS` — bold,
italic, underline, wrap, align, colours, borders). Both hang off the ROW node,
as before. `v` and `f` stay in one register together for §6.9's reason.

`OvrOp` therefore carries `m: number[]` beside `keys` and `v`, with the same
meaning `CvCellOp.m` has: the payload is the WHOLE override so a receiver in
any state can apply the claim, and the mask says which halves the write claims.
Bolding a cell while a collaborator retypes it keeps both; as one register it
kept whichever landed second, with the two replicas' sync states in perfect
agreement about the loss.

**This took `SYNC_V` to 2** (it is 3 since comment threads became parts; see
DECISIONS 2026-12-22). A build that ignores `m` applies the whole payload, which
converges with itself and DIVERGES against one that honours it (the bolder's
op takes the retyper's stale value while the retyper's op drops the bold).
`session.ts` already drops a frame whose `pv` does not match, so the version
bump turns a silent divergence into two replicas that do not speak — the
honest failure. Saved sync state from before it is discarded and the file
rejoins as a fresh adopt, which is the rule §"state+wire are versioned"
already states.

Holes closed since, all older than the split and
reachable with a single register:

* **`reconcileParked` never weighed the ROW's rebirth.** `replayStashRow` has
  always refused an entry a resurrection out-stamps; the other reader of the
  same stash did not, so an override parked at a row's death came back on
  whichever replica happened to hold the parked copy. Rig seed 520 of
  `SEEDS=800 STEPS=300 ACTORS=4`. Fixed for override keys only — extending it
  to `v␟col` diverged a value at `ACTORS=5` seed 226, and those paths are tuned
  by five closed seeds.
* **A rebirth did not sweep the overrides already in the document.**
  `applyOvr`'s birth gate filtered ops arriving after a resurrection and
  nothing touched the ones that had already landed, so an override written
  between two concurrent resurrections survived on some replicas and not
  others. `applyRins` now calls `supersedeRowOverrides`, the row-axis twin of
  `resetColumnValues`. Pinned by a hand-built three-replica case in
  `scripts/test-dash-cellfmt.ts`, verified to fail when only that call is
  removed.

* **A column that a state brings did not look at the row.** Its corrections were taken over also in a row that had been put in again
  here since they were written (`fromBefore`). An edit that arrives is refused there, and so is each of these now.

Rig: `scripts/test-dash-cellfmt.ts` for the split and the two fixes;
`scripts/test-dash-sync.ts` now races override CONTENT against override
PRESENTATION in its random steps (it used to write `{note, bg}` every time, so
the content half was never contended).

**One open, PRE-EXISTING failure**, found by that richer generator and verified
against the unmodified engine: `SEEDS=400 STEPS=300 ACTORS=5` seed 226 diverges
on a cell VALUE. It is not in the override paths; the default configuration —
what CI runs — is green.

### 6.10 `steps` is a whole-array register

`setSheetProps` refuses `steps` (it is structural), so the transform chain
travels only in sheet payloads and snapshots. Two people appending different
steps concurrently is not expressible today.

---

## 7. Convergence rig

`node scripts/test-dash-sync.ts`, modelled on `scripts/test-sync.ts`.
`SEEDS` (a COUNT, default 60) / `STEPS` (160) / `ACTORS` (3) / `SEED_ONLY` /
`DBG_NODE` / `DIFF_WIDTH` / `TRACE_SHAPE` / `TRACE_ORDER`. Write the assignments
INLINE — zsh does not word-split an unquoted `$cfg`, so `env $cfg node …` passes
the whole string as one variable name and silently applies only the first. If two
different configurations report the same check count, the variables are not
reaching the rig.

N simulated replicas mutate through the SAME patches the editor commits, ops
travel over per-(from,to) FIFO queues in random interleavings, and at
quiescence every replica's materialized workbook AND sync state must be
identical. Plus targeted cases: per-cell LWW, dictionary interning, the row
index (concurrent inserts at one place, insert beside a row someone deleted),
delete-wins, undo resurrection with a dead-window edit, column add/remove/
reorder, rid-aligned column data, sheet delete, gap buffering, log catch-up,
two-way snapshot merge of offline forks, and the five hand-built cases named in
the closed-seed accounts below (a column re-added by undo out-stamping a value
parked in its dead window; undo not truncating a dictionary a collaborator grew;
a row resurrected twice taking the winning insert's place; a second
resurrection that does not name a column keeping its value; a row insert not
clobbering a newer value parked for a buried column).

It also asserts, after every single apply on every replica, that **every column
array is exactly as long as the sheet has rows** — columnar storage addresses
cells by position, so a column one entry short returns the next row's number
for every row below the gap, silently. That check found a real store bug (§8).

`TRACE_ORDER=1` adds the second structural invariant, after every apply: **a
sheet's `rids` is sorted by (order key, rid)**. That is the fractional index's
whole contract, and `rowIndexFor` is a binary search that assumes it. One row
left at a stale key does not merely sit in the wrong place — it makes every
later insert on that replica land arbitrarily, which is how a single missed
move becomes a wholly different row order. It is off by default because it
costs a scan per apply; run it whenever anything touches row placement.

Status (all measured on the current engine):

| configuration | result |
|---|---|
| `SEEDS=200 STEPS=200 ACTORS=3` | ALL PASS (23,660 checks) |
| `SEEDS=300 STEPS=250 ACTORS=4` | ALL PASS (24,660 checks) |
| `SEEDS=800 STEPS=300 ACTORS=4` | ALL PASS (27,660 checks) |
| `SEEDS=400 STEPS=300 ACTORS=5` | ALL PASS (26,060 checks) |
| `SEEDS=200 STEPS=250 ACTORS=6` | ALL PASS (24,860 checks) |
| `SEEDS=600 STEPS=400 ACTORS=6` | ALL PASS (28,860 checks) |
| `SEEDS=1000 STEPS=250 ACTORS=6` | ALL PASS (32,860 checks) |
| `SEEDS=120 STEPS=300 ACTORS=7` | ALL PASS (24,300 checks) |
| `TRACE_ORDER=1 SEEDS=100 STEPS=300 ACTORS=7` | ALL PASS (24,060 checks) |
| `TRACE_ORDER=1 SEEDS=300 STEPS=400 ACTORS=8` | ALL PASS (27,060 checks) |

**No open failure class.** Every seed named below is closed, and each has a
hand-built deterministic case in the rig rather than a seed number, verified to
fail when — and only when — its own fix is reverted.

**Seeds 124 and 307.** They looked like one failure class and were two, both
invisible in the sync state (registers, births, tombs, positions and version
vectors all agreed on both sides; only the workbook differed by a cell).

* **124 was not a dead-window bug at all** — the column in question was never
  deleted. It was `dictLen`: an undo truncating a dictionary a collaborator had
  grown, blanking cells the undoer never touched. See §6.4.
* **307 was** the column dead window, in `replayStashRow`: a parked value was
  weighed only against the ROW's rebirth, never against the COLUMN's, so the
  replica whose row came back AFTER the column's undo restored a number that
  every replica reaching the same rebirth through `resetColumnValues` had
  correctly blanked. See §6.2.

**Seed 116 — row ORDER diverged at six actors.** Three replicas materialised
three different sequences while every register agreed. `applyRins`'s
already-here branch recorded the winning insert's order key and left the row
sitting where the LOSING insert had put it. Two actors resurrecting one row
produce two inserts; a replica that received the loser first has the row in the
document when the winner arrives and took that branch, while a replica that
received the winner first placed the row by binary search at the winning key and
discarded the loser at the "an older create" gate. Same `rpos` on both, two
sequences — and then the first replica's `rids` was no longer sorted, so every
later insert compounded it. The branch now MOVES the row (`relocateRow`,
rebuilding the column arrays through `permuteRows`, since a row's values are
addressed by position). Six actors were needed because it takes two concurrent
resurrections of one row plus a later insert to become visible.

**Seeds 374 and 184 — a value dropped by everyone except the second
resurrector.** A row resurrected twice: the first insert's payload named a
column, the second's (from an actor who had not yet heard of that column) did
not. `rnamed` holds only the CURRENT birth's claim, so the winning insert erased
the record that the first had ever claimed the column; the parked value's
authority — the first birth — became unrecognisable, `cellAuth(…, fromRow:false)`
returned the bare cell register (or nothing at all, when the value had only ever
arrived in a row payload), the stale guard saw two different stamps and dropped
it. The author of the second resurrection kept the number because it had never
parked a copy. **The minority replica was right**: an insert makes no claim on a
column it does not name, so nothing superseded the value. `replayStashRow` and
`reconcileParked` now weigh a non-claiming rebirth against the PARKED stamp, and
only something strictly newer displaces it.

**Seed 163 — the same family, found while sweeping the two above.** A write is
parked at its row's death; the row is then resurrected by an insert whose
payload names that column while the column itself is buried, and the "park what
the insert carried" loop overwrote the newer entry with the insert's own older
value. Every replica but one recovers anyway, because the write reached them
while the column was dead and is still queued on the column node — but its
AUTHOR applied it straight into a live document and the parked copy was its only
record, so the author alone lost it. Both park loops (`applyRins`'s and
`settle`'s local twin) now refuse to clobber an entry that outranks the insert,
the rule `parkColumn` has always carried.

---

## 8. What this needs from the rest of dash

None of these are in this task's ownership. Each is small, and each closes a
real hole rather than a stylistic one.

### store.ts

1. ~~**A patch hook.**~~ **DONE.** `store.beforePatch(fn)` is called from
   `commit`, `runEdit` and `invert` with the patches about to be applied and
   may replace the list; `store.afterPatch(fn)` is the other half, since the
   CRDT mints from the PRE-state and settles once the document has moved.
   `invert` passes `substitute: false` — a hook may refuse a patch it cannot
   express, and dropping one there would apply half an inverse and leave the
   undo stack describing a document that no longer exists.

   Undo and redo therefore ship as OPS now rather than a whole state snapshot.
   Measured in two tabs: an edit broadcasts one `ops` frame, the undo
   broadcasts one `ops` frame, and the peer follows both.

2. ~~**`insertRows` must clamp the write.**~~ **DONE.** `applyPatch` clamps the
   write index to the splice position, so an `at` past the end no longer leaves
   a hole and a column longer than the sheet has rows. It was reachable without
   collab too — `window.bento.commit` is a public API.

3. ~~**`deleteRows` should take the row's overrides with it**~~ **DONE.**, as
   `rowcol.deleteRowsAt` does. The inverse of `insertRows` is a bare
   `deleteRows`, so undoing an insert orphans any override added to the row in
   the meantime — on the undoing replica only, since the engine strips them
   everywhere else.
4. ~~**`setOverrides`' inverse should carry `dropEmpty`.**~~ **DONE.** Undoing the removal of
   the last override leaves `cells: {}` behind on the undoing replica while
   every peer receives it through a path that drops the container. Twelve bytes
   in the file, and a diverged document. The engine normalises it; the store
   should not create it.
5. ~~**A public "changed underneath you" event.**~~ **DONE** — `store.changedRemotely()`. Remote ops are applied
   surgically and must not enter undo history, so the session cannot use
   `commit`; it currently calls the private `emit`.

### model.ts

6. **Partitioning the rid space by actor.** Half of this has landed: `sheet.nextRid`
   is a durable monotonic watermark now (`store.ts` raises it on every structural
   edit, `rowcol.nextRidFloor` reads it, and `crdt.settleWatermark` joins the two
   replicas' values with MAX at every settle point, since a plain counter does not
   converge). What is still open is the concurrent case the watermark cannot
   reach: two replicas inserting at the same time both mint the next rid, for
   DIFFERENT rows, and rid is identity. **This must land before collab is
   enabled**; it is the one item on this list that is a correctness precondition
   rather than an improvement. The rig sidesteps it by giving each replica its
   own rid range.

### main.ts

7. Construct the session, mount the panel, connect on eligibility, and stamp
   the state on save — about six lines:
   `const sync = new SyncSession(store)`, the Share popover (`shareui.ts`,
   whose `tryJoin()` is `if (sync.shareEligible()) joinFromDoc(sync, store)` —
   done 2026-10-20),
   `sync.stampInto(store.doc)` before serializing, and `sync.setSheet(id)` when
   the visible sheet changes.

---

## 9. What is reused, and what is a port

`docs/collab-design.md` is the spec for all of it; dash speaks the same wire
format, so ONE relay serves both apps.

**Reused unchanged (protocol and semantics):** the room-id commitment to the
owner pubkey (`w` + b64url(SHA-256(pub))), the owner→invite→member signature
chain, per-socket verification, owner-signed revocation, the AES-GCM frame
envelope, `?tok` possession proof, the 25-second keepalive ping and its
fast-reconnect, refusal handling, the memory-only replay bookmark, the
BroadcastChannel same-machine transport, the hello/need/ops/p/bye/snap frames,
and dormant-until-shared eligibility.

dash's credentials are minted switched off (`collab.on: false`); `startSharing` is
the one thing that turns them on. DECISIONS 2026-12-22.

The first share gives the workbook other keys, for good (`dash/src/sync/keys.ts`, DECISIONS 2026-12-25): a copy of the file from before is a workbook of its own. The other
windows, and one opened later from the file as it was, get them sealed under the keys they have, by the `share` message between windows or from the record in this browser.
Until a file has its keys it is unsaved, and closing the window asks.

After **Reset access** this browser's other windows and older files stay off (`staysOff`, the kernel’s rule) and say why. Reset access there gives such a copy keys of its own. The other
windows, live or stopped, are told, and so is one opened later (`reset` in the `share` message).

What is typed in a window that is in no room shows in the live one beside it, which passes it on (`alone`).

**Ported, not imported:** `online.ts`. Slides' module reaches into slides'
store, model and update modules, so importing it would pull the whole slides
app into dash's bundle. PLATFORM §9 already names this: the collab engine and
relay are "shared but NOT yet in kernel/", and genericizing them is its own
project. When that project happens, these two files are the callers to
reconcile.

**Written for dash:** the engine (`crdt.ts`), the patch tap and snapshot policy
(`session.ts`), and the Share popover with its People list (`shareui.ts`,
spaces' panel, which replaced the old `people.ts` chip).

---

## 10. Public surface

```ts
// dash/src/sync/crdt.ts
class DashSync {
  constructor(actor: string)
  adopt(doc: DashDoc): void                      // a document that has never synced
  local(doc: DashDoc, patches: Patch[]): Op[]    // BEFORE the store applies them
  settle(doc: DashDoc): ApplyResult              // AFTER the store applies them
  apply(doc: DashDoc, ops: Op[]): ApplyResult    // remote ops, applied surgically
  mergeSnapshot(doc, rdoc, rstate): ApplyResult  // offline fork / late joiner
  missingFor(log: Op[], vv): Op[]                // peer catch-up
  toJSON(): SyncStateJSON
  static fromJSON(actor, j): DashSync
  get gappedActors(): string[]
  dead(node: string): boolean                    // a row or a column; of a sheet: hidden(id)
  hidden(sheet: string): boolean
  get lacking(): string[]                        // sheets shown again that this copy has not got
  unsynced: boolean                              // a patch it could not express
}
function committable(doc: DashDoc, p: Patch): boolean  // refuse before minting
```

The ordering contract is the only sharp edge: `local()` runs **before** the
store applies the patches (it has to read what a delete displaces, and its
`prev`/anchor bookkeeping only makes sense against the pre-state), and
`settle()` runs **after** (parked remote ops may have been waiting for exactly
what the user just did). `apply()` handles both halves itself.
