// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento-sync for dash — the CRDT engine. Pure data, no DOM, no imports beyond
// the model types and the store's own writer, so the same file runs in the
// browser session layer and in the node convergence rig
// (scripts/test-dash-sync.ts, node --experimental-strip-types).
//
// Design, rationale and the honest list of what LOSES DATA: docs/dash-collab.md.
// Read that before changing anything here.
//
// WHY THIS IS NOT slides/src/sync/crdt.ts
//
// Slides' engine keys per-element nodes and diffs two whole-document snapshots.
// Neither transfers. A dash workbook is COLUMNAR and dictionary-encoded: cell
// values live in per-column arrays addressed by ROW POSITION, and the document
// is routinely 10-25 MB. Two consequences set the whole shape of this file:
//
//   1. NO SNAPSHOT DIFFING. `JSON.stringify(doc)` costs ~10 ms on a 12 MB
//      workbook (store.ts measured it, which is why history here is typed
//      inverses rather than snapshots) and a shadow copy doubles resident
//      memory. So ops are minted from the store's `Patch` objects, which are
//      already a complete, position-independent description of every mutation.
//      The store's comment predicted this: "The same Patch objects are the undo
//      entries, the future CRDT ops and the agent API."
//
//   2. STATE MUST BE O(EDITS), NEVER O(ROWS). Anything per-row — an order key,
//      a birth stamp, a shadow value — is multiplied by a million. The saved
//      state also rides in the FILE (`collab.sync`), so O(rows) state would
//      undo the entire point of the 4.8-bytes-per-cell encoding. Therefore a
//      row that nobody has touched costs ZERO bytes here: rows get state only
//      when an op inserts or deletes them, and cells only when an op writes
//      them.
//
// THE ALGEBRA
//
//   - Node identity. `@doc`; `s␟<sheet>`; `c␟<sheet>␟<col>`; `r␟<sheet>␟<rid>`.
//     Column ids are SHEET-scoped (model.ts:478 — two sheets may both call a
//     column `c1`) and so are rids, so both are composite. This is slides'
//     lesson (bare ids collapsed the morph idiom) applied before it could bite.
//
//   - Cells are PROPERTIES OF THE ROW NODE, keyed by column id: register
//     `r␟s1␟7 ⟹ v␟price`. That is per-cell last-writer-wins for free, out of
//     exactly the same (lamport, actor) register machinery slides uses for
//     `x`/`fill`. Cell overrides (the `cells` overlay) are a second key space
//     on the same node, `o␟price`.
//
//   - A SPREADSHEET's cells are properties of the SHEET NODE, keyed by their row
//     and column: `s␟c1 ⟹ g␟B7` is the cell at B7, `p␟B7` its formatting, `w␟C`
//     a column width, `h␟4` a row height. That is the row that WAS row 7 when the
//     sheet began, wherever it is now: rows and columns have identities (lines.ts),
//     and one put in later is spelled by its insert (`g␟x3k.12.0|1`). The document
//     has places only. What goes out, is kept or is parked says identities, what is
//     written to the document says places, and codec.ts is the only translation:
//     `outward` on the way out, `inward` on the way in, `kept` for the stash.
//
//     It costs nothing until somebody inserts or deletes: the sheet's own lines are
//     numbers, so on every other sheet both spellings are the same text.
//
//     So an insert or a delete is ONE small op (`lin`, `lst`) and writes no cell.
//     Expressing it as writes to the addresses it lands on (#1135) converges and puts
//     what somebody else types meanwhile into the wrong row.
//
//     TWO REGISTERS PER CELL, not one and not one per field. `v` (the value)
//     and `f` (the formula that produced it) are one fact — splitting them
//     merges a formula from one replica with a cached number from another and
//     shows a cell that never existed anywhere — so they share a register with
//     everything else the cell computes (`g␟`). Presentation (`format`,
//     `color`, `bg`, `bold`, `align`, `note`) is independent of the value in
//     both directions and gets its own (`p␟`), so bolding a cell while someone
//     retypes it keeps both. That is the same split the dataset kind already
//     makes between `v␟col` and `o␟col`, for the same reason.
//
//     Which registers a write CLAIMS is diffed against the pre-state at mint
//     time (`localOne` runs before the store applies), because the patch always
//     carries the whole cell — `cellprops.ts` writes `{...cell, bold:true}` —
//     so the object alone cannot say what changed. The op carries the whole
//     cell too, plus the claim mask, so a receiver in any state can apply it.
//
//   - Row ORDER is a FRACTIONAL INDEX over rids, and the trick that makes it
//     affordable is that most rows never get one. rids are minted at insert
//     and NEVER reused (rowcol.ts is emphatic about this), which is what makes
//     them usable as identity at all. A row that came with the file takes its
//     key from its position in the adopted baseline sequence (`base`, one
//     run-length list per sheet — 20 bytes for 4200 rows), so it costs
//     nothing; only an INSERTED row stores an explicit key, minted between its
//     neighbours' keys. Order is then `sort by (key, rid)`, a pure function of
//     converged state. Cost: O(inserts) + O(sheets).
//
//     Two earlier designs failed here and the rig caught both, which is why
//     the third is spelled out. (1) An LWW register over the whole `rids`
//     list: concurrent structural edits silently drop one side's rows.
//     (2) An RGA whose inserts name an ANCHOR RID, with deleted anchors
//     resolved by walking back to the anchor's own anchor — that walk lands a
//     row ahead of rows which used to sit in between, and two replicas that
//     applied the deletes in different orders disagreed (seed 16 of 20).
//     A fractional key needs neither tombstone nor chain: neighbours may die
//     without moving anything, because the key already sits between them.
//
//   - Sheets and columns are few, so they get slides' fractional `pos` keys
//     verbatim (keyBetween/spreadKey copied below — dash cannot import from
//     slides/, and PLATFORM §9 says genericizing the engine is its own
//     project).
//
//   - Liveness is births vs tombs, highest (l,a) wins — delete beats
//     concurrent edits, an insert is a whole-node assignment that resurrects
//     by out-stamping the tomb. Values displaced during a node's dead window
//     park in `stash` and replay on resurrection only while their register is
//     still the winner. All three rules are slides', which earned them.
//
//   - Delivery is per-actor contiguous `s` with a gap buffer, plus a `pending`
//     buffer for ops naming a node we have not seen yet. Also slides'.
//
// WHAT WRITES THE DOCUMENT. Structural changes and cell writes go through the
// store's own `applyPatch` — deliberately, because rowcol.ts already names the
// failure: "Two copies of one op is how the inverse and the forward drift
// apart." A second row-splicer here would have to know about run-length rids,
// dictionary interning and dictLen truncation, and would silently diverge from
// the local path the first time either changed. Plain property sets are
// assigned directly (there is no patch that can express "delete this key" —
// `setSheetProps` refuses `undefined` on purpose — and the CRDT must be able
// to.)

import { formatRef, mapNames, mapRefs, qualify, renameSheetRefs, sheetQualifiers, colToLetters, lettersToCol } from '../a1.ts'
import { followRow, ownRow } from '../sheetfilter.ts'
import { CELL_FIELDS, SHEET_FIELDS, fieldOf, formulaKey, readField, sheetNames, writeField, type ColumnNames, type SheetNames } from '../addresses.ts'
import { movedText, type Move, type Run } from '../cellmove.ts'
import { boxText, type Box } from '../cellrules.ts'
import { judgePlacements } from '../placement.ts'
import { columnWords, formulaNames, tableWord } from '../colnames.ts'
import { applyCanvasShift, cutsOf, type CanvasShift } from '../gridshift.ts'
import { applyPatch, readCell, type Patch } from '../store.ts'
import { Undone, UNDOS_KEPT, rowsInBoth, type Instead } from './undone.ts'
import { asOf, isKept, isList, isOdd, isText, keepsNone, noteIn, ofThese, readsLike, readVal, recordsIn, typeIn, valOf, type Naming, type Note, type Val } from './value.ts'
export type { Naming } from './value.ts'
import { namesOf, rowLabel } from '../links.ts'
import { applyHide, outlineOf } from '../outline.ts'
import { APPEARANCE_FIELDS } from '../model.ts'
import { CM_GONE, applyCommentPart, cmNode, isCmNode, isPartOp, mergeOldList, mintComment, parkThread, reconcileComments, remotePart, trueReg } from './commentsync.ts'
import { idOf, keyComments, keyable } from '../commentparts.ts'
import { isUnsafeKey } from './safekey.ts'
import { MAX_L, heard, later } from './limits.ts'
import { isCell, isColumn, isSheet, maySet } from './check.ts'
import { keysOf, lostCell, packLost, pieces, unpackLost } from './pack.ts'
import { Codec, LOOSE, blocksIn, idsOf, sizeLine, type Lost, type LostCell, keyOf } from './codec.ts'
import { MAX_LINES, OWN_LINES, TOP, isBlockId, isLineId, isBeside, isRuns, both, holds as holdsLine, overlap, lineId, readLines, splitId, Lines, Axis, type AxisName, type Block, type Off, type LineId, type LineRun, type LinesJSON } from './lines.ts'
import { isRecs, orderJSON, readGroups, sameSeats, inside as inGroupOf, sorted, tooMany, withMeant, withOrder, type Group, type GroupJSON, type Meant, type Order, type Said, type Seats } from './order.ts'
import type { CanvasCell, CanvasSheet, CellOverride, Column, ColumnData, ColumnType, Comment, DashDoc, DefinedName, Sheet, TableSheet } from '../model.ts'

/**
 * Sync format version — stamped into SyncStateJSON (`v`) and every wire frame
 * (`pv`). Mismatched state and frames are DISCARDED on sight rather than
 * misread: the file still opens, it simply rejoins as a fresh adopt. Same rule
 * as slides' SYNC_V and model.ts's frozen-policy handling.
 *
 * 3: comments travel as thread parts (commentsync.ts). A version 2 build keeps
 * a part's register in its saved file and snapshot but not its value, so a copy
 * that merged one took the part as delivered and split from the others for good.
 * 4: a filter on a spreadsheet (sheetfilter.ts). A version 3 build does not move
 * the rows that it hides, and passed on a room and a file with others hidden.
 * 5: a sorted list is an order of its records (order.ts). A version 4 build would put
 * what is said of a record into another one's row.
 * 6: the font, the size, the struck-out line and the height of a cell's text are part of its
 * look. A version 5 build takes them for content: whoever made a cell bold there would have
 * taken its font away for everybody.
 * 7: nothing in it is new. A version 6 build that was away while a dataset was deleted, and shown
 * again, lost where its columns stand, and would hand that on.
 * 8: a type and a kind go out as that word, with values that are just newer than what they were made of (`on`), and an undo says
 * what it takes back (`back`). A version 7 build takes both for new values, and would write over what was typed meanwhile.
 * What versions 3 to 7 kept in a FILE is read (`READS_V`, origin.ts): it says nothing
 * that is otherwise now, and it holds edits that nobody else has yet.
 * dash's own number: the kernel's SYNC_V is a different format and stays at 2.
 */
export const SYNC_V = 8
export const READS_V: readonly unknown[] = [3, 4, 5, 6, 7, SYNC_V]

export const DOC_NODE = '@doc'

/**
 * Top-level document keys that belong to THIS COPY and never to the room.
 *
 * `collab` is the room, its keys and this copy's role; `docId` is identity;
 * `readonly`/`template` are what this copy may do and how it opens; `format`,
 * `version` and `policy` are what this build agreed to read. None of them is
 * shared content, and every one of them is something a sender could use
 * against a receiver: a `set` op or a snapshot register for `collab` made
 * every receiver adopt the SENDER'S room, and the next save wrote it into
 * their file. Senders include any writer through the relay and — with no
 * signature at all — any page on the same origin through the BroadcastChannel,
 * which on file:// is every local document.
 *
 * Refused on the way in (`applySet`, `mergeSnapshot`) and never emitted on the
 * way out (`localOne`). A key is matched on its top-level field, so
 * `collab.sync` is as local as `collab`.
 */
/**
 * Names that must never be used as an object key from remote data.
 *
 * `target[k] = v` with k `__proto__` REPLACES the target's prototype, so a
 * remote `set` named `__proto__` could make `doc.readonly` read true and
 * `doc.collab` read the sender's room through inheritance, with nothing on
 * the document itself to show for it. And this engine looks up per-node and
 * per-actor maps with `??=` (`this.stash[node] ??= {}`, `this.gap[a] ??= []`):
 * a node or actor named `constructor` or `__proto__` resolves to an INHERITED
 * object there, and the write lands on `Object` or `Object.prototype` for the
 * whole page. So all three are refused wherever a remote string becomes a
 * key, as the whole key or as any segment of a composite one (`names.x`,
 * a node id, `col:rid`). Values are never inspected — a cell may say
 * "constructor".
 */
export { heard, isUnsafeKey, MAX_L }

/** Any own object KEY at any depth that is unsafe, or any `id` that is (ids become keys later). */
export function hasUnsafeKeys(v: unknown): boolean {
  if (!v || typeof v !== 'object') return false
  // An array's keys are its indices — a 100k-row column must not run the
  // pattern 100k times. Only its elements can carry keys.
  if (Array.isArray(v)) {
    for (const x of v) if (x && typeof x === 'object' && hasUnsafeKeys(x)) return true
    return false
  }
  for (const k of Object.keys(v)) {
    if (isUnsafeKey(k)) return true
    const x = (v as Record<string, unknown>)[k]
    if (k === 'id' && isUnsafeKey(x)) return true
    if (hasUnsafeKeys(x)) return true
  }
  return false
}

/** An op whose identifiers, or whose payload's keys, could reach a prototype. */
export function isUnsafeOp(op: Op): boolean {
  const o = op as unknown as Record<string, unknown>
  for (const f of ['a', 'n', 'k', 'sh', 'col']) if (isUnsafeKey(o[f])) return true
  if (Array.isArray(o.keys) && o.keys.some(isUnsafeKey)) return true
  // payload objects: their keys are written onto nodes and maps
  for (const f of ['v', 'node', 'vals']) if (hasUnsafeKeys(o[f])) return true
  return false
}


/** the stamp of an edit no later than `l` */
const isStamp = (r: unknown, l: number): boolean => Array.isArray(r) && r.length === 2 && Number.isSafeInteger(r[0]) && r[0] >= 0 && r[0] <= l && typeof r[1] === 'string'
/** Where cells came from and went, two and two: a place in identities (codec.ts), and no text whatever */
const isMoves = (l: unknown): boolean => Array.isArray(l) && l.length <= MOVES_MAX && l.length % 2 === 0 && l.every((c) => {
  if (!c || typeof c !== 'object' || Object.keys(c).join() !== 'f' || typeof c.f !== 'string' || c.f.length > 600 || c.f[0] !== '\u0001') return false
  let v: unknown
  try { v = JSON.parse(c.f.slice(1)) } catch { return false }
  const at = Array.isArray(v) && v.length === 2 && v[0] === '=#REF!' && Array.isArray(v[1]) && v[1].length === 1 && Array.isArray(v[1][0]) && v[1][0].length === 2 && v[1][0][0] === 0 ? v[1][0][1] as unknown : null
  const corner = (x: unknown): boolean => Array.isArray(x) && x.length === 3 && ([['row', x[0]], ['col', x[1]]] as const).every(([ax, i]) => isLineId(i) && (typeof i === 'string' || i < OWN_LINES[ax]))
  return Array.isArray(at) && at.length >= 2 && at.length <= 4 && typeof at[0] === 'string' && !!at[0] && !isUnsafeKey(at[0]) && at.slice(1).every((x, i) => (i < 2 && corner(x)) || (i === 2 && (x === 'row' || x === 'col')))
})
const isHeard = (v: unknown): boolean => !!v && typeof v === 'object' && !Array.isArray(v) && !hasUnsafeKeys(v) && Object.values(v).every((n) => Number.isSafeInteger(n) && n >= 0)
/** …one that was kept in a state: a move, and nothing beside it */
const isKeptMove = (o: unknown): o is CvCellOp => validOp(o) && o.op === 'cvc' && !!o.mv && !!o.mv.length && !o.keys.length && !isUnsafeKey(o.a) && !isUnsafeKey(o.sh)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
/** what records are called (`Naming`) */
export const isNaming = (x: unknown): x is Naming => isObj(x) && (x.to === undefined || typeof x.to === 'string') && (x.of === undefined || (isObj(x.of) && Object.values(x.of).every((v) => typeof v === 'string')))
/** Is this an op at all: the fields its kind needs, and lists that match? One that
 *  is not threw wherever it was applied, for a parked one at every edit. */
export function validOp(x: unknown): x is Op {
  if (!x || typeof x !== 'object') return false
  const o = x as Record<string, any>
  if (o.in !== undefined && !(o.in && typeof o.in === 'object' && !Array.isArray(o.in) && Object.values(o.in).every((t) => typeof t === 'string' && t.length < 20))) return false
  if (o.names !== undefined && !(isObj(o.names) && Object.values(o.names).every(isNaming))) return false
  const str = (v: unknown): boolean => typeof v === 'string'
  const list = (v: unknown, n?: number): v is unknown[] => Array.isArray(v) && (n === undefined || v.length === n)
  if (!str(o.a) || !Number.isSafeInteger(o.s) || !Number.isSafeInteger(o.l) || o.l > MAX_L) return false
  if (o.saw !== undefined && !(list(o.saw) && o.saw.every((r) => list(r, 3) && Number.isSafeInteger(r[0]) && (r[0] as number) > 0 && Number.isSafeInteger(r[1]) && (r[1] as number) >= 0 && (r[1] as number) <= o.l && str(r[2]) && (r[2] as string).length <= 200))) return false
  if (o.b !== undefined && !(list(o.b) && o.b.every(isBlockId))) return false
  const node = str(o.n) && /^[scr]\u001f./.test(o.n)
  const rids = list(o.rids) && o.rids.every((r) => Number.isSafeInteger(r) && (r as number) >= 0 && (r as number) < Number.MAX_SAFE_INTEGER)
  const keys = list(o.keys) && o.keys.every(str)
  switch (o.op) {
    case 'set': return str(o.k) && (o.of === undefined || (str(o.of) && !isUnsafeKey(o.of as string))) && (o.n === undefined || str(o.n)) && maySet(o.n === DOC_NODE ? undefined : o.n, o.k, o.v)
    case 'cell': return str(o.sh) && str(o.col) && rids && list(o.v, o.rids.length)
      && [o.on, o.back].every((l) => l === undefined || (list(l) && l.every((r) => list(r, 3) && Number.isSafeInteger(r[0]) && (r[0] as number) > 0 && Number.isSafeInteger(r[1]) && (r[1] as number) >= 0 && (r[1] as number) <= o.l && str(r[2]) && (r[2] as string).length <= 200)))
    case 'ovr': case 'cvc': return str(o.sh) && keys && list(o.v, o.keys.length) && list(o.m, o.keys.length)
      && o.v.every((c) => c === null || isCell(c))
      && (o.op === 'ovr' || ((o.at === undefined || (list(o.at, o.keys.length) && o.at.every((r) => list(r, 2) && Number.isSafeInteger(r[0]) && (r[0] as number) > 0 && (r[0] as number) <= Math.max(1, o.l as number) && str(r[1]) && (r[1] as string).endsWith(`!${String(o.l).padStart(16, '0')}.${o.a}`) && (r[1] as string).length <= 200 && (r[1] as string).split('!').length === 2 && !isUnsafeKey(r[1]))))
        && (o.mv === undefined || (isMoves(o.mv) && isHeard(o.hv)))))
    case 'cvz': return str(o.sh) && keys && list(o.v, o.keys.length) && o.v.every((w) => w === null || typeof w === 'number')
    case 'lin': return str(o.sh) && (o.ax === 'row' || o.ax === 'col') && isBlockId(o.id) && Number.isSafeInteger(o.n) && o.n > 0 && o.n <= MAX_LINES[o.ax as AxisName]
      && (o.after === TOP || isLineId(o.after)) && (o.beside === undefined || isBeside(o.beside))
      && (o.off === undefined || (list(o.off) && o.off.length <= 5000 && o.off.every((r) => list(r, 4) && Number.isSafeInteger(r[2]) && (r[2] as number) >= 0 && (r[2] as number) < (o.l as number) && str(r[3])) && isRuns(o.off) && !overlap(o.off as unknown[][])))
      && (o.at === undefined || (Number.isSafeInteger(o.at) && o.at <= o.l))
    case 'lst': return (o.hv === undefined || isHeard(o.hv)) && str(o.sh) && (o.ax === 'row' || o.ax === 'col') && (o.dead === 0 || o.dead === 1) && list(o.ids) && o.ids.every((r) => list(r)) && !overlap(o.ids as unknown[][])
      && o.ids.every((x) => Array.isArray(x) && isLineId(x[0]) && Number.isSafeInteger(x[1]) && (x as number[])[1] > 0 && (x as number[])[1] <= MAX_LINES[o.ax as AxisName] && (typeof x[0] !== 'number' || (x[0] as number) + (x as number[])[1] <= OWN_LINES[o.ax as AxisName]))
      && (o.recs === undefined || (o.ax === 'row' && list(o.recs) && (o.recs as unknown[]).every((e) => list(e, 2) && isLineId((e as unknown[])[0]) && isRecs((e as unknown[])[1]))))
      && (o.vals === undefined || (list(o.vals) && (o.vals as unknown[]).every((e) => Array.isArray(e) && e.length === 2 && isStamp(e[0], o.l)
        && !!e[1] && typeof e[1] === 'object' && Object.entries(e[1] as object).every(([k, v]) => isCvKey(k) && (k[0] === 'w' || k[0] === 'h' ? typeof v === 'number' : isCell(v))))))
    case 'srt': return str(o.sh) && groupsOf(o.v) !== null && (o.on === undefined || isStamp(o.on, o.l))
    case 'hid': return str(o.sh) && (o.ax === 'row' || o.ax === 'col') && [o.hide ?? [], o.show ?? []].every((l) => isRuns(l) && l.length <= HID_RUNS && !overlap(l))
    case 'rins': return str(o.sh) && rids && (o.hv === undefined || isHeard(o.hv)) && list(o.ord, o.rids.length) && o.ord.every(str)
      && (o.vals === undefined || (!!o.vals && typeof o.vals === 'object' && Object.values(o.vals).every((v) => list(v, o.rids.length))))
    case 'rdel': return str(o.sh) && rids && (o.hv === undefined || isHeard(o.hv))
    case 'ins': return node && str(o.ord) && (o.n[0] === 's' ? isSheet(o.node) && o.n === shNode(o.node.id)
      : isColumn(o.node) && o.n === colNode(nodeSheet(o.n), o.node.id))
    case 'del': return node && (o.hv === undefined || isHeard(o.hv))
    case 'und': return node && o.n[0] === 's'
    case 'ord': return node && str(o.ord)
    default: return false
  }
}

export const LOCAL_ONLY_DOC_KEYS: ReadonlySet<string> = new Set([
  'collab', 'docId', 'readonly', 'template', 'format', 'version', 'policy',
  // what this copy's formulas point to beyond their text: everybody has their own (§6.9c)
  'refs',
  // whether a filter fits the cells of this file (sheetfilter.ts)
  'fits',
  // Volatile and history fields: never content, and the kernel engine's own
  // skipDoc. Dash has no `revisions`/`trail` today; the shared history engine
  // would bring them, and this set must already be right when it does.
  'modified', 'revisions', 'trail',
])
export const isLocalOnlyDocKey = (k: string): boolean => {
  const dot = k.indexOf('.')
  return LOCAL_ONLY_DOC_KEYS.has(dot > 0 ? k.slice(0, dot) : k)
}

/** node-id separator. U+001F cannot appear in a sheet/column id: import mints
 *  them by slugging (import.ts) and the parser repairs anything else. */
const NS = '\u001f'

export const shNode = (sheet: string): string => `s${NS}${sheet}`
export const colNode = (sheet: string, col: string): string => `c${NS}${sheet}${NS}${col}`
export const rowNode = (sheet: string, rid: number): string => `r${NS}${sheet}${NS}${rid}`
/** cell-value key on a row node */
const vKey = (col: string): string => `v${NS}${col}`
/* --- cell-override key space on a row node ---------------------------------
 *
 * TWO REGISTERS PER OVERRIDE, not one: `o␟<col>` is the override's CONTENT
 * (the hand correction, its provenance, the per-cell formula) and `q␟<col>` is
 * its PRESENTATION (bold, colours, borders, the display pattern).
 *
 * Exactly the split §6.9 of docs/dash-collab.md already made for the
 * spreadsheet kind's `g␟B7` / `p␟B7`, and made for the same reason: bolding a
 * cell while a collaborator retypes it must keep BOTH. As one register it kept
 * whichever arrived second and silently discarded the other — invisible in the
 * sync state, because the register would agree on both replicas.
 *
 * `v`/`was`/`f` deliberately stay in ONE register together (they are
 * alternatives and a split would show a formula from one replica beside a
 * cached number from another), and provenance rides with them because `by`,
 * `at`, `why` and `againstHash` are statements ABOUT that value.
 */
/** cell-override CONTENT key on a row node */
const oKey = (col: string): string => `o${NS}${col}`
/** cell-override PRESENTATION key on a row node */
const oPKey = (col: string): string => `q${NS}${col}`
const isVKey = (k: string): boolean => k.charCodeAt(0) === 118 /* 'v' */ && k[1] === NS
/** which half of an override this row-node key addresses: 1 content, 2 presentation */
const oHalf = (k: string): 1 | 2 => (k.charCodeAt(0) === 113 /* 'q' */ ? 2 : 1)
const keyCol = (k: string): string => k.slice(2)

/* --- spreadsheet (kind:'canvas') key spaces, all on the SHEET node ---------
 * `g␟B7` the cell's content, `p␟B7` its presentation, `w␟C` a column width,
 * `h␟4` a row height. The separator is what keeps them out of the sheet's
 * property namespace: U+001F cannot occur in a key `setSheetProps` can write. */
const cvKey = (a1: string): string => `g${NS}${a1}`
const cvPKey = (a1: string): string => `p${NS}${a1}`
/** size key. `axis` is 'w' (column width, keyed by LETTER) or 'h' (row height,
 *  keyed by the 1-based number) — the two halves of an A1 address, exactly as
 *  `CanvasSheet.cols`/`rows` spell them. */
const cvZKey = (axis: 'w' | 'h', k: string): string => `${axis}${NS}${k}`
/** does this sheet-node register key address spreadsheet content? */
const isCvKey = (k: string): boolean =>
  k[1] === NS && (k[0] === 'g' || k[0] === 'p' || k[0] === 'w' || k[0] === 'h')
const cvAddr = (k: string): string => k.slice(2)

/**
 * A cell's presentation fields.
 *
 * Everything NOT in this set is content — including keys a future build adds,
 * which is the conservative direction: an unknown field lands in the register
 * that already carries `v` and `f`, so at worst it is merged more coarsely than
 * it could be, never incoherently.
 */
const CV_PRES = new Set<string>([...APPEARANCE_FIELDS, 'format', 'note'])

/** stable text for one half of a cell — the comparison mint-time diffing needs */
const cvGroupText = (cell: CanvasCell | null | undefined, pres: boolean): string => {
  if (!cell) return ''
  const keys = Object.keys(cell).filter((k) => CV_PRES.has(k) === pres && cell[k] !== undefined).sort()
  return keys.map((k) => `${JSON.stringify(k)}:${JSON.stringify(cell[k])}`).join(',')
}

/** which registers a write to this cell claims: 1 = content, 2 = presentation */
const cvMask = (prev: CanvasCell | undefined, next: CanvasCell | null): number =>
  (cvGroupText(prev, false) === cvGroupText(next, false) ? 0 : 1) |
  (cvGroupText(prev, true) === cvGroupText(next, true) ? 0 : 2)

/**
 * A dataset override's presentation fields — the `q␟<col>` half.
 *
 * LITERALLY `CV_PRES`, and that is the point rather than a shortcut: the two
 * kinds carry the same appearance vocabulary (model.ts `APPEARANCE_FIELDS`),
 * so the engine must split them the same way or bolding a cell would merge
 * differently depending on which tab it was on — which is the class of drift
 * this whole change exists to end. Aliased rather than inlined so the two
 * readers below say which kind they are about.
 *
 * Anything NOT in this set is content, including keys a future build adds:
 * conservative in the safe direction, since an unknown field is then merged
 * more coarsely than it could be and never incoherently.
 */
const OV_PRES = CV_PRES

/** stable text for one half of an override — the comparison mint-time diffing needs */
const ovGroupText = (cell: CellOverride | null | undefined, pres: boolean): string => {
  if (!cell) return ''
  const keys = Object.keys(cell).filter((k) => OV_PRES.has(k) === pres && cell[k] !== undefined).sort()
  return keys.map((k) => `${JSON.stringify(k)}:${JSON.stringify(cell[k])}`).join(',')
}

/** which registers a write to this override claims: 1 = content, 2 = presentation */
const ovMask = (prev: CellOverride | undefined, next: CellOverride | null): number =>
  (ovGroupText(prev, false) === ovGroupText(next, false) ? 0 : 1) |
  (ovGroupText(prev, true) === ovGroupText(next, true) ? 0 : 2)

/**
 * The override a claim produces — cvMerge's twin, and deliberately identical
 * in shape so the two kinds cannot acquire different merge semantics.
 *
 * An override left with nothing at all is REMOVED (`null`): the overlay is
 * sparse and an empty `{}` entry is a hand correction that says nothing, which
 * validate.ts would go on to report as an override nobody can see.
 */
const ovMerge = (
  base: CellOverride | undefined, payload: CellOverride | null, mask: number,
): CellOverride | null => {
  const out: CellOverride = { ...(base ?? {}) }
  for (const half of [false, true]) {
    if (!(mask & (half ? 2 : 1))) continue
    for (const k of Object.keys(out)) if (OV_PRES.has(k) === half) delete out[k]
    for (const k of Object.keys(payload ?? {})) {
      if (OV_PRES.has(k) !== half) continue
      const v = (payload as CellOverride)[k]
      if (v !== undefined) out[k] = v
    }
  }
  return Object.keys(out).length ? out : null
}

/**
 * The cell a claim produces: take the claimed halves from the payload, keep the
 * rest of what is already there. A payload of `null` clears the halves it
 * claims, and a cell left with nothing is REMOVED — a spreadsheet is sparse,
 * and a cleared cell lingering as `{}` is neither sparse nor equal to the same
 * sheet reached another way (store.ts is emphatic; test-dash-canvascells pins it).
 */
const hasHalf = (c: object | null | undefined, pres: boolean): boolean => { for (const k in c ?? {}) if (CV_PRES.has(k) === pres) return true; return false }
const cvMerge = (base: CanvasCell | undefined, payload: CanvasCell | null, mask: number): CanvasCell | null => {
  const out: CanvasCell = { ...(base ?? {}) }
  for (const half of [false, true]) {
    if (!(mask & (half ? 2 : 1))) continue
    for (const k of Object.keys(out)) if (CV_PRES.has(k) === half) delete out[k]
    for (const [k, v] of Object.entries(payload ?? {})) {
      if (CV_PRES.has(k) === half && v !== undefined) out[k] = v
    }
  }
  return Object.keys(out).length ? out : null
}

/** a fixed order of values */
const rank = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1))) : x)) ?? ''
/** the half of a cell that this register is about; a size as it is */
const halfOf = (key: string, v: unknown): unknown => {
  if (!v || typeof v !== 'object') return v
  const l = Object.entries(v).filter(([k, x]) => CV_PRES.has(k) === (key[0] === 'p') && x !== undefined)
  return l.length ? Object.fromEntries(l) : null
}
/** the row or the column of `B7`, from 0; -1 for what is no address. (All cells of a sheet are asked.) */
const lineAt = (a1: string, ax: AxisName): number => {
  let i = 0, c = 0, r = 0
  for (; i < a1.length; i++) { const x = a1.charCodeAt(i) - 64; if (x < 1 || x > 26) break; c = c * 26 + x }
  const from = i
  for (; i < a1.length; i++) { const x = a1.charCodeAt(i) - 48; if (x < 0 || x > 9) return -1; r = r * 10 + x }
  return !c || i === from || !r ? -1 : ax === 'row' ? r - 1 : c - 1
}
/** is a line among these? */
const within = (runs: readonly LineRun[]): (id: LineId) => boolean => {
  const by = new Map<string, Array<[number, number]>>()
  for (const [id, n] of runs) { const [src, k] = splitId(id); (by.get(src) ?? by.set(src, []).get(src)!).push([k, k + n]) }
  for (const l of by.values()) l.sort((x, y) => x[0] - y[0])
  return (id) => {
    const [src, k] = splitId(id), l = by.get(src)
    if (!l) return false
    let lo = 0, hi = l.length - 1
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (l[m][0] <= k) lo = m; else hi = m - 1 }
    return l[lo][0] <= k && k < l[lo][1]
  }
}
/** everything a spreadsheet in identities says, by register */
function *valuesIn(s: Sheet): Iterable<[string, unknown]> {
  if (s.kind !== 'canvas') return
  for (const [k, c] of Object.entries(s.cells ?? {})) {
    if (!c || typeof c !== 'object' || !idsOf(k)) continue
    if (hasHalf(c, false)) yield [cvKey(k), c]
    if (hasHalf(c, true)) yield [cvPKey(k), c]
  }
  for (const [k, v] of Object.entries(s.cols ?? {})) yield [cvZKey('w', k), v]
  for (const [k, v] of Object.entries(s.rows ?? {})) yield [cvZKey('h', k), v]
}
/** A sheet as another one that can be edited by itself: what an edit changes in place is copied,
 *  what it replaces is shared. */
/** Is a column changed twice at once, and its values with it (undoing a change of kind)? The second says how the
 *  whole column is, so it has to know the first. */
function twice(patches: readonly Patch[]): boolean {
  const l = patches.flatMap((p) => (p.op === 'setColumn' ? [p] : []))
  return l.length > 1 && l.some((p, i) => (p.data !== undefined || p.patch.type !== undefined) && l.some((q, j) => i !== j && q.sheet === p.sheet && q.col === p.col))
}
function light(s: Sheet): Sheet {
  const out = { ...s } as Record<string, unknown>
  if (s.kind === 'table') { out.rids = clone(s.rids); out.columns = s.columns.map((c) => ({ ...c })); out.data = structuredClone(s.data) }
  for (const k of ['cells', 'cols', 'rows']) if (out[k]) out[k] = { ...out[k] as object }
  if (out.comments) out.comments = clone(out.comments)
  return out as unknown as Sheet
}

const canvasOf = (doc: DashDoc, id: string): CanvasSheet | undefined => {
  const s = doc.sheets.find((x) => x.id === id)
  return s && s.kind === 'canvas' ? s : undefined
}

/** sheet id out of a sheet/column/row node id */
/** the sheet that an edit is about */
export const sheetOf = (o: Op): string | undefined => ('sh' in o ? o.sh : 'n' in o && typeof o.n === 'string' && o.n && o.n !== DOC_NODE ? nodeSheet(o.n) : undefined) // (also asked of one that was not looked at yet)
const nodeSheet = (node: string): string => {
  const i = node.indexOf(NS)
  const j = node.indexOf(NS, i + 1)
  return j < 0 ? node.slice(i + 1) : node.slice(i + 1, j)
}
const nodeTail = (node: string): string => node.slice(node.indexOf(NS, node.indexOf(NS) + 1) + 1)

/* eslint-disable no-console */
const dbg = (id: string, msg: string) => {
  const g = globalThis as unknown as { __dbgNode?: string; __dbgTag?: string }
  // comma-separated so one run can watch a row and the column that fights it
  if (g.__dbgNode && g.__dbgNode.split(',').includes(id)) console.log(`      [dbg ${g.__dbgTag ?? ''} ${msg}]`)
}

// ---------------------------------------------------------------------------
// fractional order keys — base-62 midstrings (copied from slides/src/sync/crdt.ts;
// pure functions, no behaviour change, and the two engines must agree on
// nothing so the duplication is inert)
// ---------------------------------------------------------------------------

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const D = (c: string) => DIGITS.indexOf(c)

/** A key strictly between `a` and `b` ('' = unbounded on that side). */
export function keyBetween(a: string, b: string): string {
  let out = ''
  for (let i = 0; ; i++) {
    const da = i < a.length ? D(a[i]) : 0
    const db = i < b.length ? D(b[i]) : 62
    if (da === db) { out += DIGITS[da]; continue }
    if (db - da > 1) return out + DIGITS[Math.floor((da + db) / 2)]
    out += DIGITS[da]
    for (let j = i + 1; ; j++) {
      const ta = j < a.length ? D(a[j]) : 0
      if (62 - ta > 1) return out + DIGITS[Math.floor((ta + 62) / 2)]
      out += DIGITS[ta]
    }
  }
}

const spreadWidth = (n: number): number => Math.max(2, Math.ceil(Math.log(n + 2) / Math.log(62)) + 1)
/** …all of one length, for keys that get something appended: `UV` + `ann` would stand after `UVa` + `ann`. */
export const evenKey = (i: number, n: number): string => spreadKey(i, n).padEnd(spreadWidth(n), '0')
/** Deterministic evenly-spread key for index i of n (file adoption). */
export function spreadKey(i: number, n: number): string {
  let v = (i + 1) / (n + 1)
  let out = ''
  const need = spreadWidth(n)
  for (let k = 0; k < need; k++) {
    v *= 62
    const d = Math.min(61, Math.floor(v))
    out += DIGITS[d]
    v -= d
  }
  while (out.length > 1 && out.endsWith('0')) out = out.slice(0, -1)
  return out === '0' ? '1' : out
}

// ---------------------------------------------------------------------------
// run-length rid helpers
// ---------------------------------------------------------------------------

export type Rle = Array<[number, number]>

const rleCount = (rle: Rle): number => rle.reduce((n, [, c]) => n + c, 0)

export const rleExpand = (rle: Rle): number[] => {
  const out: number[] = []
  for (const [start, count] of rle) for (let i = 0; i < count; i++) out.push(start + i)
  return out
}

export const rleCompress = (flat: number[]): Rle => {
  const out: Rle = []
  for (const rid of flat) {
    const tail = out[out.length - 1]
    if (tail && tail[0] + tail[1] === rid) tail[1]++
    else out.push([rid, 1])
  }
  return out
}

/** position of `rid`, or -1. Walks runs, so it is O(runs) not O(rows). */
export const rleIndex = (rle: Rle, rid: number): number => {
  let i = 0
  for (const [start, count] of rle) {
    if (rid >= start && rid < start + count) return i + (rid - start)
    i += count
  }
  return -1
}

/** rid at position `i`, or 0. */
const rleAt = (rle: Rle, i: number): number => {
  if (i < 0) return 0
  let seen = 0
  for (const [start, count] of rle) {
    if (i < seen + count) return start + (i - seen)
    seen += count
  }
  return 0
}

const rleHas = (rle: Rle, rid: number): boolean => rleIndex(rle, rid) >= 0

// ---------------------------------------------------------------------------
// ops
// ---------------------------------------------------------------------------

export type Reg = [number, string] // [lamport, actor]

/** so many places a move may name (a list with a filter is cut in many runs); a longer one is made and not told as one */
const MOVES_MAX = 2000, MOVES_KEPT = 100, MINE_KEPT = 2000
/** A stamp just newer than `r`, and older than any other that is: its actor goes on with who made it now, and when. */
const just = (r: Reg, l: number, a: string): Reg => [Math.max(1, r[0]), `${r[1].split('!')[0]}!${String(l).padStart(16, '0')}.${a}`]
/** who wrote it, and when, for a stamp like that too */
const byOf = (r: Reg): string => { const i = r[1].indexOf('!'); return i < 0 ? r[1] : r[1].slice(i + 18) }
const whenOf = (r: Reg): number => { const i = r[1].indexOf('!'); return i < 0 ? r[0] : Number(r[1].slice(i + 1, i + 17)) || r[0] }
const newer = (l: number, a: string, r: Reg | undefined): boolean =>
  !r || l > r[0] || (l === r[0] && a > r[1])
/**
 * Strictly older than the register — the test a property write must use.
 *
 * Not `!newer(...)`: that also rejects the register's OWN op, and an op can be
 * re-applied legitimately. A value gated behind a dead node advances the
 * register and parks, and when the node comes back the parked op replays with
 * exactly the stamp already recorded. `!newer` swallowed it, so the value
 * arrived nowhere while a replica that saw the resurrection first kept it.
 * Re-applying an op is idempotent by construction — same stamp, same value.
 */
const older = (l: number, a: string, r: Reg | undefined): boolean =>
  !!r && (l < r[0] || (l === r[0] && a < r[1]))
const regNewer = (x: Reg, y: Reg | undefined): boolean => newer(x[0], x[1], y)
/** is what is known here, if anything, older than that? */
const olderThan = (at: Reg, r: Reg | undefined): boolean => !r || regNewer(at, r)
const cmpReg = (x: Reg, y: Reg): number => x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0)

/** the registers that an edit of values writes, in order */
const placesIn = (o: Op): Array<[string, string]> => (o.op === 'cell' ? o.rids.map((x): [string, string] => [rowNode(o.sh, x), vKey(o.col)])
  : o.op === 'ovr' ? o.keys.flatMap((k): Array<[string, string]> => { const c = k.slice(0, k.indexOf(':')), n = rowNode(o.sh, Number(k.slice(c.length + 1))); return [[n, oKey(c)], [n, oPKey(c)]] })
    : o.op === 'set' && o.n !== undefined ? [[o.n, o.k]] : [])
const runsOf = (l: readonly Reg[]): NonNullable<OpBase['from']> => { const out: NonNullable<OpBase['from']> = []; for (const [x, a] of l) { const t = out[out.length - 1]; if (t && t[1] === x && t[2] === a) t[0]++; else out.push([1, x, a]) } return out }
/** `saw` of an edit by this person: what stood there of somebody else's */
const sawOf = (l: ReadonlyArray<Reg | undefined>, me: string): Pick<OpBase, 'saw'> => { const m = l.map((r): Reg => (r && r[0] > 0 && r[1].split('!')[0] !== me ? [r[0], r[1].split('!')[0]] : [0, ''])); return m.some((r) => r[0]) ? { saw: runsOf(m) } : {} }
/** when each value of an edit was written; one that says nothing, or nonsense, is as old as itself */
export const writtenAt = (o: Op, n: number): Reg[] => {
  if (o.op === 'cell' && o.on && !o.from) return stampsOf(o)
  const own: Reg = [o.l, o.a], out: Reg[] = []
  if (Array.isArray(o.from)) for (const x of o.from) {
    const [k, l, a] = Array.isArray(x) ? x : [], ok = Number.isSafeInteger(k) && k! > 0 && Number.isSafeInteger(l) && l! <= o.l && typeof a === 'string'
    for (let i = 0; i < (ok ? k! : 1) && out.length < n; i++) out.push(ok ? [l!, a!] : own)
    if (out.length >= n) break
  }
  while (out.length < n) out.push(own)
  return out
}

/** the stamps of the values that it writes */
const stampsOf = (o: CellOp): Reg[] => (o.on ? writtenAt({ l: o.l, a: o.a, from: o.on } as Op, o.rids.length).map((r) => just(r, o.l, o.a)) : o.rids.map((): Reg => [o.l, o.a]))
const stampAt = (o: CellOp, i: number): Reg => (o.on ? stampsOf(o)[i] : [o.l, o.a])
/** …and it with these of its values alone */
function some(o: CellOp, on: readonly number[]): CellOp {
  const runs = (l: CellOp['on']): { r?: Array<[number, number, string]> } => { if (!l) return {}; const w = writtenAt({ l: o.l, a: o.a, from: l } as Op, o.rids.length); return { r: runsOf(on.map((i) => w[i])) } }
  return { ...o, rids: on.map((i) => o.rids[i]), v: on.map((i) => o.v[i]), ...(o.back ? { back: runs(o.back).r } : {}), ...(o.on ? { on: runs(o.on).r } : {}), ...(o.from ? { from: runs(o.from).r } : {}), ...(o.saw ? { saw: runs(o.saw).r } : {}) }
}

export interface OpBase {
  /** on the first of the edits that put another version of the workbook here (`SyncSession.restore`): who did it, and of when that version is, for the notice that the others get; `true`: they took that back */
  ver?: [string, number | null, true?]
  a: string // actor
  s: number // per-actor contiguous sequence (delivery / version vector)
  l: number // lamport (conflict order)
  /** made again by whoever had put back what it is about (`returned`): an insert or a delete is not repeated once more, or two
   *  people would do it without end */
  re?: 1
  /** Whose value stood there, as its author saw it, where it was not their own: `[how many, lamport, actor]` for each cell in turn (`0, ''`: nobody's, or their own). So whoever
   *  is written over by somebody who had not heard of them is told, and nobody else (clash.ts). Nothing hangs on it: an edit without it is as good. */
  saw?: Array<[number, number, string]>
  /** …and an edit of values that are older than it: from when, as `[how many, lamport, actor]`, for each `placesIn` in turn. What was
   *  written after that, and is still on its way, is newer than this. Older builds ignore it. */
  from?: Array<[number, number, string]>
  /** By column, of what type it was when these values were written into it, where one of them is not what such a column makes
   *  of its text (`001` that somebody typed among numbers). By another type they are read as the change of type read the others (`readsAs`). */
  in?: Record<string, ColumnType>
  /** by column that was a link when this was written, or a list of choices: what the records are called that it links to, as its author saw them.
   *  For who has no such column there by now. By record, so that it fits whichever of the rows are left of this edit */
  names?: Record<string, Naming>
  /** clears what is in a row or a column that the same step deletes: it is no edit of its own, and is not made again */
  with?: 1
}

/** per-(node, key) LWW register. `n` absent = the document node. `v` absent =
 *  delete the key — the one spelling of a delete, because `JSON.stringify`
 *  erases `{k: undefined}` and a delete that evaporates on the wire lands on
 *  one replica only (rowcol.ts met this hazard twice and says so). */
/** `of`: it stands for something written on this sheet, which was deleted before the file it comes from was saved (session.ts `stampInto`). `un`: that was an undo
 *  of values of its author, and these are the stamps that it took back, and the rows */
export interface SetOp extends OpBase { op: 'set'; n?: string; k: string; v?: unknown; of?: string; un?: Array<[number, string, Array<[number, number]>]> }
/** what an undo of values took back: the stamps, and the rows of each, without the column */
export function takesBack(o: Op): NonNullable<SetOp['un']> {
  if (o.op !== 'cell' || !o.back) return []
  const by = new Map<string, { w: Reg; l: number[] }>()
  writtenAt({ l: o.l, a: o.a, from: o.back } as Op, o.rids.length).forEach((w, i) => { if (w[1].split('!')[0] === o.a) (by.get(`${w[0]}`) ?? by.set(`${w[0]}`, { w: [w[0], o.a], l: [] }).get(`${w[0]}`)!).l.push(o.rids[i]) })
  return [...by.values()].map(({ w, l }) => [w[0], w[1], rleCompress(l.sort((x, y) => x - y)) as Array<[number, number]>])
}

/** cell VALUES for one column: per-(row, column) LWW. Many rids per op because
 *  a paste or a fill-down is one gesture and must be one undo step, one op. */
/** `hv`: how far its author had heard, when the step made choices, a link … of the column, or undid that: whoever typed in it meanwhile is told */
/** `on`: it writes nothing of its own, but what is there as the column has it now (records for names, names for records), and this is the stamp of what each was made
 *  of, as `[how many, lamport, actor]`: it is just newer than that (`just`). So what somebody typed meanwhile is newer than it, in every copy and whoever is there.
 *  `back`: it takes these values back (an undo): who has put one of them back in, as it was newer than what stood there, takes it out again. */
export interface CellOp extends OpBase { op: 'cell'; sh: string; col: string; rids: number[]; v: unknown[]; hv?: Record<string, number>; on?: Array<[number, number, string]>; back?: Array<[number, number, string]> }

/** cell OVERRIDES (the `cells` overlay), keys `<colId>:<rid>` exactly as the
 *  document stores them. `null` deletes (and is what survives JSON). */
/**
 * DATASET cell overrides, keyed `<colId>:<rid>` on the ROW node.
 *
 * `v[i]` is the WHOLE override as the writer left it (or `null` = removed) and
 * `m[i]` is which halves of it this write CLAIMS — 1 content, 2 presentation,
 * 3 both. The payload is whole so a receiver in any state can apply the claim;
 * the mask is what stops a bold click from also re-asserting a hand correction
 * the writer never touched. `CvCellOp` below carries the identical pair for the
 * spreadsheet kind, and the two are meant to stay identical.
 *
 * `m` is REQUIRED rather than optional, and SYNC_V went to 2 with it: an old
 * client would ignore the field and apply the whole payload, which converges
 * with itself and diverges against a new one (its concurrent bold takes the
 * new client's stale value while the new client's retype drops the bold).
 * Version-gating the frame turns a silent divergence into two replicas that
 * simply do not speak, which is the honest failure.
 */
export interface OvrOp extends OpBase {
  op: 'ovr'; sh: string; keys: string[]; v: Array<CellOverride | null>; m: number[]
}

/**
 * SPREADSHEET cells (`kind:'canvas'`), keyed by A1 address on the sheet node.
 *
 * `v[i]` is the WHOLE cell as the writer left it (or `null` = removed, the
 * spelling that survives JSON), and `m[i]` is which halves of it this write
 * CLAIMS — 1 content, 2 presentation, 3 both. The payload is whole so a
 * receiver in any state can apply the claim; the mask is what stops a bold
 * click from also re-asserting a value the writer never touched.
 *
 * Many addresses per op because a paste, a fill and a delete are each one edit
 * to a reader and must be one undo step — the same rule `setCanvasCells` gives.
 */
export interface CvCellOp extends OpBase {
  op: 'cvc'; sh: string; keys: string[]; v: Array<CanvasCell | null>; m: number[]
  /** The stamp of each content, where it is not that of the edit: a reference that follows a cell that was moved, and what a cut
   *  empties, are just newer than what they are made from (`just`), so whatever is typed there at the same moment is newer. */
  at?: Reg[]
  /** Cells were cut and are pasted here: where from and where to, two and two, as formulas (`followed`)… */
  mv?: CanvasCell[]
  /** …and how far their author had heard everybody then */
  hv?: Record<string, number>
}

/** SPREADSHEET column widths and row heights. `keys` are already prefixed
 *  `w<letter>` / `h<number>`, so one op carries both axes exactly as the patch
 *  does. `null` removes the entry (and the container with the last of them —
 *  applyPatch owns that rule, and it is why this is a separate op there). */
export interface CvSizeOp extends OpBase {
  op: 'cvz'; sh: string; keys: string[]; v: Array<number | null>
}
const moveId = (o: { a: string; s: number }): string => `${o.a}:${o.s}`

/**
 * Row insert. `ord[i]` is the row's fractional key, never a position:
 * positions shift under concurrency and a key does not. `vals` is colId → one
 * value per rid, the shape store.ts's insertRows patch already carries.
 */
export interface RinsOp extends OpBase {
  op: 'rins'; sh: string; rids: number[]; ord: string[]
  vals?: Record<string, unknown[]>
  /** how far its author had heard, when it puts rows back: what somebody typed in them that they had not heard is not in it */
  hv?: Record<string, number>
}

/** Row delete. Carries nothing but the rids: a fractional key needs no
 *  tombstone to stay meaningful, so a dead row leaves nothing behind but its
 *  tombstone stamp. */
export interface RdelOp extends OpBase { op: 'rdel'; sh: string; rids: number[]; hv?: Record<string, number> }

/**
 * Sheet or column insert (the node id says which).
 *
 * A COLUMN insert carries metadata only — never its values. Its values follow
 * as an ordinary `cell` op, minted in the same commit. That is a deliberate
 * narrowing: while a column payload assigned cells, every cell in the sheet
 * had TWO possible owners (the column's payload and the row's), the answer
 * depended on which insert out-stamped the other, and the rig kept finding
 * orderings where two replicas disagreed about a number. With values riding as
 * cell ops there is exactly one writer per cell and the register decides, as
 * it does for everything else.
 *
 * The price, stated plainly: adding a fully-populated column mints one
 * register per cell, so a 100k-row column costs ~100k register entries in the
 * sync state (and in `collab.sync` if the file is saved mid-session). Adding
 * columns in bulk is what IMPORT does, and import creates a whole SHEET, whose
 * insert does carry its rows wholesale. See docs/dash-collab.md.
 */
export interface InsOp extends OpBase {
  op: 'ins'; n: string; ord: string
  node: Sheet | Column
  /**
   * A column's storage ENCODING (never its values). The receiver creates the
   * column empty in this encoding and the cell op fills it. Without it a
   * re-created column could come back `raw` on one replica and `dict` on
   * another, and then the same write lands as the number 5795 here and the
   * string "5795" there — dictionary storage interns through String().
   */
  enc?: 'raw' | 'dict'
  /** in place of what was there: how far its author had heard everybody, so that somebody whose words are not in it
   *  can be told */
  hv?: Record<string, number>
}
/** `hv`, of every delete: how far its author had heard. Who typed in it meanwhile is told, however long ago that was */
export interface DelOp extends OpBase { op: 'del'; n: string; hv?: Record<string, number> }
/** a deleted sheet is shown again, as it is now: it went on receiving edits (`attic`) */
export interface UndOp extends OpBase { op: 'und'; n: string }
export interface OrdOp extends OpBase { op: 'ord'; n: string; ord: string }

/** SPREADSHEET rows or columns put in: `n` lines after the line `after` (lines.ts). `id`
 *  names the block; its lines are `<id>.0`, `<id>.1`… */
export interface LinOp extends OpBase { op: 'lin'; sh: string; ax: AxisName; id: string; n: number; after: LineId; beside?: LineRun[]
  /** What others had deleted of `beside`. Whoever gets this first hears of those deletes with
   *  it: else a total would end before these rows, though its author saw them inside. */
  off?: Off[]
  /** the clock it was first made at, when a crash backup makes it again (restore.ts) */
  at?: number }
/** SPREADSHEET rows or columns taken out (`dead`), or brought back with what was in them */
export interface LstOp extends OpBase {
  op: 'lst'; sh: string; ax: AxisName; ids: LineRun[]; dead: 0 | 1; hv?: Record<string, number>
  /** What its author keeps of them, by register, and since which edit. A copy that has it takes
   *  nothing from here (`place`); one that opened a file without its sync state has not. */
  vals?: Array<[Reg, Record<string, unknown>]>
  /** rows of a sorted list, deleted: the records that were seen in them (order.ts) */
  recs?: Array<[LineId, Meant]>
}
/** A list on a SPREADSHEET sorted: which record lies in which row from now on, all of the sheet's. The later one stands.
 *  `on`: the order that its author had, by when it was made. */
export interface SrtOp extends OpBase { op: 'srt'; sh: string; v: GroupJSON[]; on?: Reg }

/** `b`, on any op: the inserts it names lines of. It waits until they are here. */
/** Rows or columns hidden and shown again, each by itself; the later word on a line counts.
 *  Their field (`rowOutline.hidden`) is written whole by a group's edits: a word older
 *  than that says nothing any more. */
/** in one message; more hidden lines go in several */
const HID_RUNS = 5000
export interface HidOp extends OpBase { op: 'hid'; sh: string; ax: AxisName; hide?: LineRun[]; show?: LineRun[] }
export type Op = (SetOp | HidOp | CellOp | OvrOp | CvCellOp | CvSizeOp | RinsOp | RdelOp | InsOp | DelOp | UndOp | OrdOp | LinOp | LstOp | SrtOp) & { b?: string[] }

// ---------------------------------------------------------------------------
// serializable state
// ---------------------------------------------------------------------------

interface PosEntry { p: string; o: string; r: Reg }

export interface SyncStateJSON {
  /** Of a window that was opened from a file whose sharing had been stopped, until its person writes again: how far they had heard when they closed it, and the version that they put back
   *  meanwhile (its first edit, who, of when). For notices alone: such a file has no edits to say it (session.ts, `sinceStopped`). */
  had?: Record<string, number>
  ver?: [string, string, number | null]
  v: number
  lamport: number
  vv: Record<string, number>
  /** NESTED by node, so a row's twelve cell registers name the row once. The
   *  flat `"<node> <key>"` map slides uses would repeat a 40-byte composite
   *  row-node id per cell — measurable in a file, not in a deck. */
  regs: Record<string, Record<string, Reg>>
  pos: Record<string, PosEntry>
  births: Record<string, Reg>
  tombs: Record<string, Reg>
  /** the last moves of cells (`CvCellOp.mv`), for who hears of them with a state and not as edits */
  mvs?: CvCellOp[]
  /** the last values of datasets that somebody took back, for the same reason: an edit from before that may bring one of them in again */
  undos?: CellOp[]
  /** …and of the rest only that they were: dataset, column, stamp, rows. Somebody has typed there since, and what stood there before is said to nobody */
  taken?: Array<[string, string, number, string, Rle]>
  /** inserted row node → its fractional order key. Baseline rows are absent
   *  and derive theirs from `base`, which is the whole scaling trick. */
  rpos: Record<string, string>
  /**
   * inserted row node → the columns its insert actually carried.
   *
   * One entry per inserted ROW (a dozen short ids), not one per cell, which is
   * what keeps this O(inserts). It is what makes "the insert supersedes older
   * writes" precise: an insert minted before a column existed says nothing
   * about that column, and must not out-stamp a value written into it.
   */
  rnamed: Record<string, string[]>
  /** sheet id → the row sequence as ADOPTED (from the file, or from a sheet
   *  insert's payload). Gives baseline rows the anchor they never had an op
   *  for. Run-length encoded: 20 bytes for 4200 rows. */
  base: Record<string, Rle>
  /** (of a dataset's values with their note, `Val`) */
  stash: Record<string, Record<string, Parked>>
  /**
   * sheet id → the rows and columns its latest insert brought, and that insert.
   *
   * Re-inserting a sheet (undoing its deletion) assigns it whole: these are alive
   * as of the insert, whatever was deleted before it, and what is not among them
   * and was added before it is not there. Without a record the answer depended on
   * which of the two a copy heard of first.
   */
  born?: Record<string, { r: Reg; rids: Rle; cols: string[] }>
  /** deleted sheets that were left out (`withoutSheets`) */
  less?: string[]
  /** what was written in lines that are deleted, and is not in here: by register, since which edit (`DashSync.gaps`) */
  gaps?: Record<string, Record<string, Reg>>
  /** what was typed, where the type that the column has now reads it as something else: by cell, and the edit that wrote it (`DashSync.asTyped`) */
  asTyped?: Record<string, Record<string, Val>>
  /** sheets that this copy may not have all of (`DashSync.thin`) */
  thin?: string[]
  /** hash of the document these edits began from (origin.ts). Two states with the
   *  same one are two selections from the same edits. */
  o?: string
  /** edits taken in and still waiting for the row, column or sheet they name: the
   *  version vector counts them, so nobody would ever send them again */
  pending?: Record<string, Op[]>
  /** sheets that are deleted, whole: they go on receiving edits (docs/dash-collab.md §6.9b) */
  attic?: Record<string, Sheet>
  /** what a sheet was called, by id, when it is shown as "… (2)" (docs/dash-collab.md §6.9c, rule 6) */
  want?: Record<string, string>
  /** when a deleted sheet was last shown again */
  backs?: Record<string, Reg>
  /** Values of datasets that are older than their stamp (`from`): dataset, register, stamp, its rows, and since when. */
  ages?: Array<[string, string, number, string, Rle, NonNullable<OpBase['from']>]>
  /** which cells the person of this file has typed in: dataset, column, stamp and number of the edit, rows (`DashSync.mine`; the values are in the document) */
  mine?: Array<[string, string, number, string, number, Rle]>
  /** rows, columns and datasets that were put back, by the stamp of that, and how far whoever did it had heard */
  knew?: Array<[number, string, Record<string, number>, string[]]>
  /** it was begun from a file whose state had been left out: that nothing is known here of a
   *  cell does not say that nobody cleared it */
  cut?: 1
  /** rows and columns put into and taken out of spreadsheets that are not here at all (lines.ts).
   *  The others carry their own (`CanvasSheet.lines`), in every file, shared or not. */
  lines?: LinesJSON
  /** which rows and columns were hidden (`del`) and shown (`back`) one by one, and when */
  hid?: LinesJSON
  /** what a delete cut short, by identity (codec.ts): node, then the places that lost the
   *  same thing, and that */
  lost?: Record<string, Array<[string, unknown]>>
}

export interface ApplyResult {
  changed: boolean
  /** rows/columns/sheets appeared or moved — the grid must relayout, not repaint */
  structure: boolean
  /** something else than cells of a spreadsheet and widths was carried out: also an edit that had been waiting for this one */
  more?: boolean
}

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T)

// ---------------------------------------------------------------------------

export class DashSync {
  actor: string
  lamport = 0
  vv: Record<string, number> = {}
  private seq = 0
  regs: Record<string, Record<string, Reg>> = {}
  pos: Record<string, PosEntry> = {}
  births: Record<string, Reg> = {}
  tombs: Record<string, Reg> = {}
  rpos: Record<string, string> = {}
  rnamed: Record<string, string[]> = {}
  base: Record<string, Rle> = {}
  stash: Record<string, Record<string, Parked>> = {}
  private born: Record<string, { r: Reg; rids: Rle; cols: string[] }> = {}
  /** Sheets that are deleted, by id. While the engine is at work they are in the document
   *  like the others (`whole`), so that nothing has to know about them. */
  private attic: Record<string, Sheet> = {}
  backs: Record<string, Reg> = {}
  private partial = false
  /** This copy knows what is in the workbook and not since when: its file had no room for the state (session.ts `stampInto`). */
  get poor(): boolean { return this.partial }
  /** SyncStateJSON.o; undefined once this document holds something no edit says */
  origin: string | undefined
  /** ops naming a node we have not seen yet, keyed by node id */
  private pending: Record<string, Op[]> = {}
  /** which row is which, on every spreadsheet */
  lines = new Lines()
  /** the last word on each line's being hidden, kept as deletes are */
  private hid = new Lines()
  /** node → key → what a delete cut short there: `LostCell`, or for a field and a name
   *  the whole value in identities */
  get lost(): Record<string, Record<string, unknown>> { this.readNow(); return this.known }
  set lost(v: Record<string, Record<string, unknown>>) { this.unread = null; this.known = v }
  private known: Record<string, Record<string, unknown>> = {}
  /** What a file says of it is looked through when it is first asked for: tens of thousands of formulas
   *  take a moment, and most files are only read. Before anything is changed: it is of the text as it was. */
  private unread: Generator<void> | null = null
  private readNow(): void { this.readSome(Infinity) }
  /** …a little at a time, while nobody does anything (session.ts); true while there is more */
  readSome(ms: number): boolean {
    const g = this.unread, doc = this.unreadOf
    this.unread = null
    if (!g || !doc) return false
    const end = performance.now() + ms
    this.whole(doc, () => { for (;;) { if (g.next().done) { this.unreadOf = null; return } if (performance.now() > end) { this.unread = g; return } } })
    return !!this.unread
  }
  private unreadOf: DashDoc | null = null
  /** …and what was known of a place before it was written over, for an undo */
  private oldLost = new Map<string, unknown[]>()
  /** …before the last commit of this copy, of each place it wrote. A step remembers that (`lineMark`):
   *  while it is taken back, it is what the text it gives back means. */
  private priors = new Map<string, unknown>()
  private prior: Map<string, unknown> | null = null
  /** sheets that a commit took whole, so that nothing else is known of them than that says */
  private wholes = new Set<string>()
  private sure = new Set<string>()
  /** references that are there again, by what is written: the text here says so too, in `recut` */
  private healed = new Map<string, unknown>()
  /** out-of-order ops per actor awaiting their gap to fill */
  private gap: Record<string, Op[]> = {}
  /**
   * Per-sheet row order as of the last mutation we know about — the PRE-state
   * a local delete needs (it has to read the cell values it displaces before
   * the store removes them) and the list an insert's anchors are read off.
   * Run-length encoded, so a 4200-row sheet is 20 bytes here too.
   */
  private rids: Record<string, Rle> = {}
  /**
   * Local structural changes waiting for the store to apply them.
   *
   * `local()` runs BEFORE the store mutates the document, so it cannot do the
   * reclaiming that the remote paths do inline. The session calls settle()
   * straight after the commit and these are replayed there.
   */
  private bringing = false
  /** How far the count of each person has come in what was heard of them. It only ever rises from one edit of a person to the next, so whatever of theirs is not heard
   *  yet is beyond it, however low it is beside the counts of others. */
  private upTo: Record<string, number> = {}
  /** …by a state or a file: the highest that it shows of each (and none beyond its own clock) */
  private cameTo(j: SyncStateJSON): void {
    const up = (l: unknown, a: unknown): void => { if (typeof l !== 'number' || typeof a !== 'string' || !a || !Number.isSafeInteger(l) || l > (j.lamport ?? 0)) return; const i = a.indexOf('!'), who = i < 0 ? a : a.slice(0, i); if (who && !isUnsafeKey(who) && l > (this.upTo[who] ?? 0)) this.upTo[who] = l }
    for (const m of [j.births, j.tombs]) for (const r of Object.values(m ?? {})) up(r?.[0], r?.[1])
    for (const n in j.regs) if (n[0] === 'r') for (const r of Object.values(j.regs[n])) up(r[0], r[1])
    for (const e of Array.isArray(j.ages) ? j.ages : []) for (const t of Array.isArray(e?.[5]) ? e[5] : []) up(t?.[1], t?.[2])
  }
  /** …and what was in rows that are put back */
  private localBack: Array<{ sh: string; col: string; rids: number[]; vals: unknown[]; said: Reg }> = []
  private localRows: Array<{ sh: string; rid: number; birth: Reg; named: string[]; vals: Record<string, unknown> }> = []
  /** sheets a local commit put in: what others buried meanwhile is not in them */
  private localSheets: string[] = []
  private localCols: Array<{ sh: string; col: string; birth: Reg; enc?: 'raw' | 'dict'; rids: number[]; vals: unknown[]; /** the edit that carries them */ said?: Reg }> = []
  /**
   * A local patch this engine cannot express as ops (a future patch op, or one
   * of the store's reserved `applySteps`/`refreshBinding`). The session ships a
   * state snapshot instead of silently dropping the change — an edit the user
   * believes landed is the one failure mode worth extra machinery.
   */
  unsynced = false

  /** base-62-safe form of the actor id, appended to every minted order key */
  private keySuffix: string

  constructor(actor: string) {
    this.actor = actor
    this.keySuffix = actor.replace(/[^0-9A-Za-z]/g, '') || '1'
  }

  /** actors with buffered out-of-order ops → catch-up should be requested */
  get gappedActors(): string[] {
    return Object.keys(this.gap).filter((a) => this.gap[a].length)
  }

  /** deleted sheets that everybody has put away (not one from before sharing began). What may be missing of one is asked for once it is shown, as after an undo */
  putAwaySheets(): Record<string, Sheet> { return Object.fromEntries(Object.entries(this.attic).filter(([id]) => !this.own.has(id))) }
  /** sheets that somebody has shown again and that are not here: a file may leave out what is deleted */
  get lacking(): string[] {
    const asked = Object.keys(this.pending).filter((n) => n[0] === 's' && !this.hidden(nodeSheet(n)) && !!(this.pos[n] || this.tombs[n] || this.births[n]) && this.pending[n].some((o) => o.op === 'und')).map(nodeSheet)
    return [...new Set([...asked, ...[...this.thin].filter((id) => !this.hidden(id)), ...this.staying()])]
  }
  /** Every sheet is deleted, and one that stays before the one that is shown here (`spare`) is not here: a file had left it out.
   *  All of those that were deleted later, since nobody may have the last. */
  private staying(): string[] {
    const here = this.spare(), out: string[] = []
    if (here === null) return out
    const t = this.tombs[shNode(here)]
    for (const n of Object.keys(this.tombs)) {
      if (n[0] !== 's') continue
      const id = nodeSheet(n), c = cmpReg(this.tombs[n], t)
      if (!this.deleted(id)) return []
      if (id !== here && (c > 0 || (c === 0 && id > here)) && !this.attic[id] && !this.doc.sheets.some((s) => s.id === id)) out.push(id)
    }
    return out
  }
  /** …of which nothing at all is here */
  get missing(): string[] { return this.lacking.filter((id) => !this.doc.sheets.some((s) => s.id === id)) }
  /** What is known of a sheet beside what it shows: two copies that look the same may differ in it. */
  whatIsKnown(sheet: string): unknown {
    const of = <V,>(m: Record<string, V>): Record<string, V> => Object.fromEntries(Object.entries(m).filter(([n]) => nodeSheet(n) === sheet))
    return [of(this.lost), of(this.births), of(this.tombs), this.lines.sheetJSON(sheet) ?? null]
  }
  /** a sheet, and since when it is shown (again) */
  shownSince(sheet: string): string { const n = shNode(sheet); return JSON.stringify([sheet, this.births[n], this.backs[n]]) }
  /** …or that are here as somebody put them in, without what was written on them before that was heard */
  private thin = new Set<string>()
  /** Has this copy something of a sheet that is there by now, and that they may not have (all of)? */
  holdsMore(rdoc: DashDoc, r: SyncStateJSON): boolean {
    const thin = new Set<unknown>(Array.isArray(r.thin) ? r.thin : []), theirs = new Set(rdoc.sheets.map((s) => s.id))
    return [...this.doc.sheets.map((s) => s.id), ...Object.keys(this.attic)].some((id) => {
      if (theirs.has(id)) return thin.has(id)
      const n = shNode(id), t = r.tombs?.[n]
      return !!t && [this.births[n], this.backs[n], r.births?.[n], r.backs?.[n]].some((x) => !!x && regNewer(x, t))
    })
  }
  /** (from others: only of a sheet that there was, and not without end) */
  private suspect(id: unknown): void {
    if (typeof id !== 'string' || isUnsafeKey(id) || this.thin.size >= 1000) return
    const n = shNode(id)
    if (this.pos[n] || this.tombs[n] || this.births[n]) this.thin.add(id)
  }
  /** is this sheet deleted? It is kept all the same (`attic`), and is edited as if it were not */
  hidden(sheet: string): boolean { return this.deleted(sheet) && this.spare() !== sheet }
  private deleted(sheet: string): boolean {
    const n = shNode(sheet), t = this.tombs[n], b = this.births[n], u = this.backs[n]
    return !!t && !(b && regNewer(b, t)) && !(u && regNewer(u, t))
  }
  /** A workbook has a sheet. When people delete the last ones at the same moment, the one that
   *  was deleted last stays, for everybody. */
  private spare(): string | null {
    // (nor is one that a merge is about to put in)
    if (this.coming.some((s) => (s.kind === 'table' || s.kind === 'canvas') && (s.put || !this.deleted(s.id)))) return null
    let last: Sheet | null = null
    for (const l of [this.doc.sheets, Object.values(this.attic)]) for (const s of l) {
      if (s.kind !== 'table' && s.kind !== 'canvas') continue
      if (!this.deleted(s.id)) return null
      const c = last ? cmpReg(this.tombs[shNode(s.id)], this.tombs[shNode(last.id)]) : 1
      if (c > 0 || (c === 0 && s.id > last!.id)) last = s
    }
    return last?.id ?? null
  }
  /** …and is said to be there from then on, or it would go when another one is brought back. */
  rescue(doc: DashDoc): Op[] {
    this.doc = doc
    return doc.sheets.filter((s) => this.deleted(s.id)).map((s) => {
      const n = shNode(s.id), o: UndOp = { ...this.stamp(), op: 'und', n }
      this.backs[n] = [o.l, o.a]
      return o
    })
  }
  /** `f` with the deleted sheets in the document too; after it each is where it belongs. */
  private whole<T>(doc: DashDoc, f: () => T): T {
    if (!this.inside) this.readNow()
    if (this.inside++) { try { return f() } finally { this.inside-- } }
    const away = Object.values(this.attic), had = new Set(Object.keys(this.attic))
    this.doc = doc
    this.attic = {}
    doc.sheets.push(...away)
    try { return f() } finally {
      this.inside--
      for (let i = doc.sheets.length - 1; i >= 0; i--) if (this.hidden(doc.sheets[i].id)) {
        const s = doc.sheets.splice(i, 1)[0]
        this.attic[s.id] = s
        if (!had.has(s.id)) this.takenSheet(s.id)
      }
    }
  }
  private inside = 0
  /** Every time a sheet was put in whole: which, and what was parked for the version before it. An
   *  undo step may bring that version back, and says nothing of what was in its deleted lines. */
  private versions: Array<{ id: string; parked: Gone; /** which of it nobody else has (`own`) */ mine: string[] }> = []
  private version(id: string): void {
    const n = shNode(id)
    const parked = Object.entries(this.stash[n] ?? {}).filter(([k]) => isCvKey(k) && this.parked(n, k))
    this.versions.push({ id, parked: Object.fromEntries(parked.map(([k, e]) => [k, e.v])), mine: parked.filter(([k, e]) => this.own.get(`${n} ${k}`) === e).map(([k]) => k) })
  }
  /** dead iff the latest delete out-stamps the latest insert; a sheet never is (`hidden`) */
  dead(node: string): boolean {
    if (node[0] === 's') return false
    const t = this.tombs[node], b = this.births[node]
    if (!t && !b) return false
    const member = node[0] === 'r' || node[0] === 'c'
    const sh = member ? this.born[nodeSheet(node)] : undefined
    // its sheet was inserted since: with it, or without it (`born`)
    if (sh && (!b || !regNewer(b, sh.r)) && (!t || !regNewer(t, sh.r))) return !this.brought(node)
    return !!t && (!b || !regNewer(b, t))
  }

  /** did the sheet's latest insert bring this row or column? */
  private brought(node: string): boolean {
    const sh = this.born[nodeSheet(node)]
    return !!sh && (node[0] === 'r' ? rleHas(sh.rids, Number(nodeTail(node))) : sh.cols.includes(nodeTail(node)))
  }
  /** when the sheet of this line was put in, if that says anything about it: a dataset says nothing of a row that was deleted then */
  private withSheet(node: string): Reg | undefined { return node[0] === 'r' && this.born[nodeSheet(node)] && !this.brought(node) ? undefined : this.births[shNode(nodeSheet(node))] }
  /** A sheet was put in whole at `r`: its rows stand as that says, those that came later where they
   *  were put. What was known of the order of its rows, and what is kept of its deleted comments, is
   *  of the version before. */
  private dropOld(sheet: string, r: Reg): void {
    const rows = rowNode(sheet, 0).slice(0, -1)
    for (const n of Object.keys(this.rpos)) if (n.startsWith(rows) && !(this.births[n] && regNewer(this.births[n], r))) delete this.rpos[n]
    delete this.base[sheet]
    for (const [n, st] of Object.entries(this.stash)) if (isCmNode(n) && nodeSheet(n) === sheet) {
      for (const [k, e] of Object.entries(st)) if (!regNewer(trueReg(e.r), r)) delete st[k]
      if (!Object.keys(st).length) delete this.stash[n]
    }
  }
  private bear(sheet: Sheet, r: Reg): void {
    this.dropOld(sheet.id, r)
    if (sheet.kind === 'table') this.base[sheet.id] = clone(sheet.rids)
    if (sheet.kind === 'table') this.born[sheet.id] = { r: clone(r), rids: clone(sheet.rids), cols: sheet.columns.map((c) => c.id) }
    else delete this.born[sheet.id]
  }

  /**
   * THE AGE OF A VALUE in a dataset is the newest of its own edits and of every insert of its row that named its column,
   * however and in whatever order a copy heard of them (and nothing counts that is older than its column, or its sheet).
   *
   * A row that is deleted and put back is inserted again, and may be by two people. `births` and `rnamed` hold the newest
   * insert only; a column that only another one named has that one's stamp as its register. So nothing is kept for a
   * row that was put in once, and an insert that does not name a column takes nothing from it.
   */
  private bornAgain(node: string, at: Reg, named: string[]): void {
    const b = this.births[node], l = this.rnamed[node] ?? []
    const [old, cols] = b && regNewer(b, at) ? [at, named.filter((c) => !l.includes(c))] : [b, l.filter((c) => !named.includes(c))]
    // (a value that is not here, and is known to have been, goes on being asked for)
    if (old) for (const c of cols) if (olderThan(old, this.reg(node, vKey(c))) && olderThan(old, this.gaps[node]?.[vKey(c)])) this.setReg(node, vKey(c), clone(old))
    if (old !== at) { this.births[node] = clone(at); if (named.length) this.rnamed[node] = named; else delete this.rnamed[node] }
  }
  /** …and of a state that is taken in: what only the older of the two inserts named, here or there */
  private bornApart(r: SyncStateJSON): SyncStateJSON {
    const regs: SyncStateJSON['regs'] = { ...r.regs }
    for (const [n, b] of Object.entries(r.births ?? {})) {
      const mine = this.births[n]
      if (n[0] !== 'r' || !mine || cmpReg(mine, b) === 0) continue
      const l = this.rnamed[n] ?? [], t = r.rnamed?.[n] ?? []
      if (regNewer(b, mine)) { for (const c of l) if (!t.includes(c) && olderThan(mine, this.reg(n, vKey(c))) && olderThan(mine, this.gaps[n]?.[vKey(c)])) this.setReg(n, vKey(c), clone(mine)) }
      else for (const c of t) if (!l.includes(c) && olderThan(b, regs[n]?.[vKey(c)]) && olderThan(b, r.gaps?.[n]?.[vKey(c)])) regs[n] = { ...regs[n], [vKey(c)]: clone(b) }
    }
    return { ...r, regs }
  }

  /** Is what a cell held at that age known to be missing here (a file had left it out)? Then what stands there is not it. */
  private notHere(node: string, key: string, r: Reg): boolean { const g = this.gaps[node]?.[key]; return !!g && !regNewer(r, g) }

  /**
   * A VALUE IS WHAT IT WAS IN THE COLUMN IT WAS WRITTEN INTO. A colleague made the column text and took that back, while
   * this window wrote values down again as the text that they were for a moment; whoever heard that afterwards had text in a
   * column of numbers, a whole column of it, and it was in no sum. So every value is read by the type that its column has now.
   * One that a column of its own type would read as something else says of what type that was (`in`), and is left alone there.
   */
  private saysInto(doc: DashDoc, o: Op): Op {
    if ((o.op !== 'cell' && o.op !== 'rins') || o.in || o.names) return o
    const into: Record<string, ColumnType> = {}, names: Record<string, Naming> = {}, t = tableOf(doc, o.sh), at_ = o.op === 'cell' ? stampsOf(o) : o.rids.map((): Reg => [o.l, o.a])
    const note = (rid: number, c: string, e: Val): void => { (this.asTyped[rowNode(o.sh, rid)] ??= {})[vKey(c)] = e }
    for (const [c, l] of o.op === 'cell' ? [[o.col, o.v] as const] : Object.entries(o.vals ?? {})) {
      const was = t?.columns.find((x) => x.id === c), at = colNode(o.sh, c), mint = this.mints.get(at), had = mint ?? was, col = had && this.ends.has(at) ? { ...had, ...this.ends.get(at), ...(mint ? { type: mint.type } : {}) } : had, type = typeIn(col)
      l.forEach((v, i) => { if (type && isOdd(v, type)) { into[c] = type; note(o.rids[i], c, valOf(clone(v), at_[i], { in: type })) } })
      const name = this.namingOf(doc, l, [col, was])
      if (!name) continue
      names[c] = name
      l.forEach((v, i) => { if (Array.isArray(v)) note(o.rids[i], c, valOf(clone(v), at_[i], { as: ofThese(name, v) })) })
    }
    return { ...o, ...(Object.keys(into).length ? { in: into } : {}), ...(Object.keys(names).length ? { names } : {}) }
  }
  /** What the records in these values of one column are called, or that they are choices. The values say themselves which: records are numbers,
   *  choices are text. The column may have changed its kind in the very step that wrote them. `cols`: as it is after that, and before. */
  private namingOf(doc: DashDoc, l: readonly unknown[], cols: ReadonlyArray<Partial<Column> | undefined>): Naming | undefined {
    const lists = l.filter((v): v is unknown[] => Array.isArray(v) && v.length > 0)
    if (!lists.length) return undefined
    if (!lists.some((v) => typeof v[0] === 'number')) return {}
    const col = cols.find((c) => c?.kind === 'link')
    if (!col) return undefined
    const to = col.inverseOf || !col.to ? undefined : tableOf(doc, col.to)
    return { to: to?.id ?? col.to ?? '', of: Object.fromEntries((to ? [...new Set(lists.flatMap(recordsIn))] : []).flatMap((x) => { return [[x, rowLabel(to!, x) || ''] as const] })) } // (its table may be deleted. A record without a name says so: `nameOf`)
  }
  /** …without the names of records that are deleted, or were since, or that are in none of its rows: for what leaves this window */
  private named_(x: Naming, v: readonly unknown[], at: Reg): Naming { const l = ofThese(x, v.flatMap(recordsIn)); return l.of ? { ...l, of: Object.fromEntries(Object.entries(l.of).filter(([rid]) => !this.nameless(x.to!, Number(rid), at))) } : l }
  unnamed(o: Op): Op {
    if ((o.op !== 'cell' && o.op !== 'rins') || !o.names) return o
    const l = (c: string): readonly unknown[] => (o.op === 'cell' ? (c === o.col ? o.v : []) : o.vals?.[c] ?? [])
    return { ...o, names: Object.fromEntries(Object.entries(o.names).map(([c, x]) => [c, this.named_(x, l(c), [o.l, o.a])])) }
  }
  /** Has this record no name in an edit of that age? Not while it is deleted, and never again in an edit from before that: it would depend on who
   *  still knew it. (One that was deleted before, and is back, had its name when that edit was made.) What is shown goes by it and what leaves this window. */
  private nameless(to: string, rid: number, at: Reg): boolean { const l = [shNode(to), rowNode(to, rid)]; return this.hidden(to) || l.some((n) => this.dead(n) || (!!this.tombs[n] && regNewer(this.tombs[n], [whenOf(at), byOf(at)]))) }
  /** the columns that the edit at hand puts in, which the document has not got yet */
  private mints = new Map<string, Column>()
  /** …and what a column is at the end of the step at hand: a change of kind writes the values first, while it is still the other, and so does an undo */
  private ends = new Map<string, Partial<Column>>()
  /**
   * What was typed, of the values that their column reads as something else now, or would by itself. `1,200.5` in a column that was
   * made one of numbers for a moment came back as `1200.5` where that had been heard meanwhile, and as it was typed elsewhere: so a
   * value is always read from what was typed. It counts as long as that edit (`r`) is the one that the cell holds.
   */
  private asTyped: Record<string, Record<string, Val>> = {}
  private typedOf(node: string, key: string, r: Reg | undefined): Val | undefined { const e = this.asTyped[node]?.[key]; return e && cmpReg(e.r, r ?? [0, '']) === 0 && !(e.r[0] <= 0 && this.births[node]) ? e : undefined } // (what was in the file has no edit, and is as old as can be; a row that was put in since has nothing of it)

  // --- a value of a dataset: where it comes from (value.ts), and the one way into the document (`putVals`, `valShown`)

  /** …in an edit */
  private inOp(o: CellOp | RinsOp, col: string, i: number, r: Reg = o.op === 'cell' ? stampAt(o, i) : [o.l, o.a]): Val { const v = clone((o.op === 'cell' ? o.v : o.vals?.[col] ?? [])[i] ?? null); return valOf(v, r, noteIn(o, col, v)) }
  /** …in the document, in the row at `at`. (While its column has just got another type or kind from elsewhere (`restored`, `rekinded`), what stands there is still of the one before.) */
  private standing(t: TableSheet, col: string, at: number, rid = rleAt(t.rids, at)): Val {
    const n = rowNode(t.id, rid), k = vKey(col), r = this.cellAuth(t.id, rid, k, this.rowNames(n, col)), v = t.data[col] ? readCell(t.data[col], at) : undefined
    const e = this.typedOf(n, k, r), type = this.restored.has(colNode(t.id, col)) || this.rekinded.has(colNode(t.id, col)) ? undefined : typeIn(t.columns.find((c) => c.id === col))
    return e ?? valOf(clone(v), r ?? [0, ''], isOdd(v, type) ? { in: type } : {})
  }
  /** …in the document, whose column has just been given another type or another storage: it is not said of what type it was, only what was typed */
  private stoodThere(t: TableSheet, col: string, at: number, rid: number, r: Reg | undefined): Val { return this.typedOf(rowNode(t.id, rid), vKey(col), r) ?? valOf(t.data[col] ? clone(readCell(t.data[col], at)) : undefined, r ?? [0, ''], {}) }
  /** …in somebody else's document */
  private theirs_(s: SyncStateJSON, t: TableSheet, col: string, at: number, rid = rleAt(t.rids, at)): Val {
    const n = rowNode(t.id, rid), r = authIn(s, n, col), v = t.data[col] ? readCell(t.data[col], at) : undefined, e = s.asTyped?.[n]?.[vKey(col)], type = typeIn(t.columns.find((c) => c.id === col))
    return e && r && cmpReg(e.r, r) === 0 ? clone(e) : valOf(clone(v), r ?? [0, ''], isOdd(v, type) ? { in: type } : {})
  }
  /** …one of this window's own, as it was just written */
  private mine_(n: string, key: string, v: unknown, r: Reg): Val { return this.typedOf(n, key, r) ?? valOf(clone(v), r, {}) }
  private readsAs(x: Val, col: Pick<Column, 'type' | 'kind'> | undefined): unknown { return readVal(x, col, (to, rid) => this.nameOf(to, rid, x)) }
  /** What a record is called in this value. (A file that was saved while it was deleted has left its name out, and it may be back: then as it is called now.) */
  private nameOf(to: string, rid: number, x: Val): string | undefined {
    if (this.nameless(to, rid, x.r)) return undefined
    const had = x.as?.of?.[rid], t = had === undefined ? tableOf(this.doc, to) : undefined
    return had ?? (t && rleHas(t.rids, rid) ? rowLabel(t, rid) : undefined)
  }
  /** what is written into the document for it. What was typed is kept, where that is not the same */
  private valShown(t: TableSheet, rid: number, col: string, x: Val, now = t.columns.find((c) => c.id === col)): unknown {
    const n = rowNode(t.id, rid), k = vKey(col), had = this.asTyped[n]?.[k]
    if (x.v === null || x.v === undefined) return x.v // (whoever says that it is empty means that: it may be from before its column)
    x = this.typedOf(n, k, x.r) ?? x
    const v = this.readsAs(x, now)
    if (isKept(x, v) && !(had && !regNewer(x.r, had.r))) (this.asTyped[n] ??= {})[k] = clone(x)
    return clone(v)
  }
  private putVals(doc: DashDoc, t: TableSheet, col: string, l: ReadonlyArray<readonly [number, Val]>): void {
    if (l.length) applyPatch(doc, { op: 'setCells', sheet: t.id, col, rids: l.map(([rid]) => rid), v: l.map(([rid, x]) => this.valShown(t, rid, col, x) ?? null) })
  }
  /** What an undo puts in a column that is a lookup by now, or again: it is sent, and stays beneath, unseen, here as everywhere. */
  private keptBeneath(doc: DashDoc, patches: Patch[], ops: readonly Op[]): void {
    const none = new Map<string, boolean>(), is = (sh: string, c: string): boolean => {
      const k = `${sh} ${c}`; if (none.has(k)) return none.get(k)!
      const put = patches.find((p) => p.op === 'addColumn' && p.sheet === sh && p.column.id === c) as Extract<Patch, { op: 'addColumn' }> | undefined, col = put?.column ?? tableOf(doc, sh)?.columns.find((x) => x.id === c)
      none.set(k, !!col && keepsNone({ ...col, ...this.ends.get(colNode(sh, c)) })); return none.get(k)!
    }
    for (const o of ops) if (o.op === 'cell' && is(o.sh, o.col)) o.rids.forEach((rid, i) => { const x = this.inOp(o, o.col, i); if (x.v !== null && x.v !== undefined) (this.asTyped[rowNode(o.sh, rid)] ??= {})[vKey(o.col)] = x })
    const blank = (l: ColumnData): ColumnData => ({ enc: 'raw', v: Array.from({ length: l.enc === 'dict' ? l.idx.length : l.enc === 'raw' ? l.v.length : 0 }, () => null) })
    for (const p of patches) {
      if (p.op === 'setCells' && is(p.sheet, p.col)) p.v = p.v.map(() => null)
      else if (p.op === 'insertRows' && p.values) p.values = Object.fromEntries(Object.entries(p.values).map(([c, l]) => [c, is(p.sheet, c) ? l.map(() => null) : l]))
      else if (p.op === 'addColumn' && p.data && p.data.enc !== 'pack' && is(p.sheet, p.column.id)) p.data = blank(p.data)
      else if (p.op === 'setColumn' && p.data && p.data.enc !== 'pack' && is(p.sheet, p.col)) p.data = blank(p.data)
    }
  }
  /** …and what is beneath in this row */
  private beneath_(sh: string, rid: number, c: string): Val | undefined {
    const n = rowNode(sh, rid), k = vKey(c), r = this.cellAuth(sh, rid, k, this.rowNames(n, c)), e = this.typedOf(n, k, r); if (e || !r) return e
    // (what came for it while its column was away waits for that)
    const ent = this.stash[n]?.[k], o = this.pending[colNode(sh, c)]?.find((o): o is CellOp => o.op === 'cell' && o.rids.includes(rid) && cmpReg(stampAt(o, o.rids.indexOf(rid)), r) === 0)
    return o ? this.inOp(o, c, o.rids.indexOf(rid)) : ent && cmpReg(ent.r, r) === 0 ? ent as Val : undefined
  }
  /** By cell: what was beneath when this window made another kind of a lookup, which empties the column, and the edit that said so. Taken back, it is beneath again. */
  private cleared = new Map<string, { x: Val; r?: Reg }>()
  /** By cell: what was beneath a lookup before an undo wrote there, for each such undo. The step that takes it back has seen only that the cell showed nothing. */
  private unseen = new Map<string, Array<{ x: Val; r: Reg }>>()
  /** …but where somebody had typed over it when it was taken back: once they take that back too, what they come upon is this emptiness, which nobody means any more (`revive`). */
  private revived = new Map<string, { sh: string; rid: number; c: string; x: Val; r: Reg }>()
  /** Lookups that this person made and took back. If one is a lookup all the same, as a colleague's undo at that moment made it one again, another kind shows the values and does not empty it. */
  private tookBack = new Map<string, boolean>() // (true: another kind has shown them since, and if that is taken back it is as before)
  /** it waits for its row, its column or its sheet, as it is */
  private parkVal(node: string, col: string, x: Val): void { (this.stash[node] ??= {})[vKey(col)] = clone(x) }
  /** A column was made a link or is none any more: what stands in it of edits that its author did not know is read again. */
  private rekinded = new Set<string>()
  /**
   * …and the columns whose type or storage came from elsewhere. Two people change the type of one column at the same moment, and one
   * of the two changes no value by it (numbers are money as they are), so it is sent as that word alone: the type is of the
   * one and the values are of the other. All of them are read by the type that the column has now, once everything is in.
   * (`mine`: a change that this window made. Its store has read the values, but not from what was typed.)
   */
  private restored = new Set<string>()
  /** Before a column gets another type, by whomever: a text that its type of now would read as something else is meant as it is, and says so from here on (`007` in a file, among numbers). */
  private saysNow(node: string): void {
    const sh = nodeSheet(node), c = nodeTail(node), t = tableOf(this.doc, sh), d = t?.data[c], type = typeIn(t?.columns.find((x) => x.id === c))
    if (!t || !d || d.enc === 'pack' || this.restored.has(node) || !(d.enc === 'dict' ? d.dict : d.v).some((v) => isOdd(v, type))) return
    for (const [i, rid] of rleExpand(t.rids).entries()) {
      const v = readCell(d, i), n = rowNode(sh, rid), k = vKey(c); if (!isOdd(v, type)) continue
      const r = this.cellAuth(sh, rid, k, this.rowNames(n, c))
      if (!this.typedOf(n, k, r) && !(r && this.notHere(n, k, r))) (this.asTyped[n] ??= {})[k] = this.standing(t, c, i, rid)
    }
  }
  private kindOf_(node: string, was: { kind?: Column['kind'] } | undefined, is: { kind?: Column['kind'] } | undefined): void { if (isList(was) || isList(is) || keepsNone(was) !== keepsNone(is)) { this.saysNow(node); if (keepsNone(is)) this.linksSay(node); this.rekinded.add(node); this.restored.add(node) } }
  /** Before a column of links becomes a lookup: what stands beneath says of which dataset the records are. */
  private linksSay(node: string): void {
    const sh = nodeSheet(node), c = nodeTail(node), t = tableOf(this.doc, sh), d = t?.data[c], col = t?.columns.find((x) => x.id === c)
    if (!t || !d || d.enc !== 'raw' || col?.kind !== 'link' || !col.to || this.restored.has(node)) return
    rleExpand(t.rids).forEach((rid, i) => {
      const v = readCell(d, i), n = rowNode(sh, rid), k = vKey(c); if (!Array.isArray(v) || !recordsIn(v).length) return
      const x = this.standing(t, c, i, rid)
      if (!x.as && !this.notHere(n, k, x.r)) (this.asTyped[n] ??= {})[k] = { ...clone(x), as: { to: col.to! } }
    })
  }
  /** a column that is put in by somebody else, or again */
  private anew_(node: string, was: Column | undefined, is: Column | undefined): void { this.restored.add(node); this.kindOf_(node, was, is) }
  /** a record or its table was deleted, or is back: what links to it is read again */
  private buriedNow = false
  private readAgain(doc: DashDoc, all = false, mine = false): void {
    if (this.unsaid.length || this.sweep) this.takeOut(doc)
    if (this.buriedNow) { all = true; this.buriedNow = false } // (a record that is deleted has no name)
    if (all || this.rekinded.size) for (const [n, m] of Object.entries(this.asTyped)) for (const [k, e] of Object.entries(m)) {
      const sh = nodeSheet(n), c = keyCol(k), rid = Number(nodeTail(n))
      if (!(this.rekinded.has(colNode(sh, c)) || (all && e.as !== undefined))) continue
      const t = tableOf(doc, sh), col = t?.columns.find((x) => x.id === c), i = t ? rleIndex(t.rids, rid) : -1, r = this.cellAuth(sh, rid, k, this.rowNames(n, c)) ?? [0, ''] // (a value of the file has no edit)
      if (r[0] <= 0 && r[1] === '' && this.births[n]) continue // (nor is it in a row that was put in since: what is in that, its insert or an edit says)
      if (!t || !col || i < 0 || cmpReg(r, e.r) !== 0 || this.notHere(n, k, r) || !room(t, c) || [colNode(sh, c), shNode(sh)].some((x) => this.births[x] && !regNewer(r, this.births[x]))) continue
      const v = this.valShown(t, rid, c, e) ?? null, was = readCell(t.data[c], i) ?? null
      if (!same(v, was)) applyPatch(doc, { op: 'setCells', sheet: sh, col: c, rids: [rid], v: [clone(v)] })
    }
    this.rekinded.clear()
    for (const node of this.restored) {
      const sh = nodeSheet(node), c = nodeTail(node), t = tableOf(doc, sh), col = t?.columns.find((x) => x.id === c), d = t?.data[c]
      if (!t || !col || !d || d.enc === 'pack') continue
      const rids = rleExpand(t.rids), was = rids.map((_, i) => readCell(d, i) ?? null)
      const now = rids.map((rid, i) => { const n = rowNode(sh, rid), k = vKey(c), r = this.cellAuth(sh, rid, k, this.rowNames(n, c)); if (was[i] === null || (mine && !this.typedOf(n, k, r))) return was[i]
        // (what stands for a value that is missing here is read like the others, but not kept as that value)
        const x = this.stoodThere(t, c, i, rid, r)
        return (r && this.notHere(n, k, r) ? this.readsAs(x, col) : this.valShown(t, rid, c, x)) ?? null })
      // (a dictionary holds nothing but text)
      if (d.enc === 'dict' && !(isText(col.type) && !isList(col))) t.data[c] = { enc: 'raw', v: clone(now) as never }
      else { const on = now.flatMap((v, i) => (same(v, was[i]) ? [] : [i])); if (on.length) applyPatch(doc, { op: 'setCells', sheet: sh, col: c, rids: on.map((i) => rids[i]), v: on.map((i) => clone(now[i])) }) }
    }
    this.restored.clear()
  }
  private typedOut(): { asTyped?: SyncStateJSON['asTyped'] } {
    for (const [n, m] of Object.entries(this.asTyped)) {
      for (const [k, e] of Object.entries(m)) { const r = this.cellAuth(nodeSheet(n), Number(nodeTail(n)), k, this.rowNames(n, keyCol(k))); if (r && regNewer(r, e.r)) delete m[k] } // (written over since)
      if (!Object.keys(m).length) delete this.asTyped[n]
    }
    return Object.keys(this.asTyped).length ? { asTyped: this.asTyped } : {}
  }

  /** did the insert that created this row carry a value for `col`? */
  private rowNames(node: string, col: string): boolean {
    const l = this.rnamed[node]
    return !!l && l.includes(col)
  }

  private reg(node: string, key: string): Reg | undefined {
    return this.regs[node]?.[key]
  }
  private setReg(node: string, key: string, r: Reg): void {
    if (key === OUTLINE.row || key === OUTLINE.col) { const ax = key === OUTLINE.row ? 'row' : 'col', sh = nodeSheet(node); if (!this.hidWas[ax].has(sh)) this.hidWas[ax].set(sh, this.hidSince(node, ax)) }
    const regs = this.regs[node] ??= {}, was = regs[key]
    // (which of what one person wrote another has written over: undo asks, `whose`)
    if (was && (byOf(was) === this.actor) !== (byOf(r) === this.actor)) (byOf(was) === this.actor ? this.over : this.under).set(`${node} ${key}`, Math.min(whenOf(was), this.lamport))
    regs[key] = r
    if (node[0] === 'c' && key === 'type') { this.saysNow(node); this.restored.add(node) } // (its kind: `putKey`)
  }
  /** By `<node> <key>`: the latest of ours that somebody else wrote over, and the latest of somebody else's that we did. */
  private over = new Map<string, number>()
  private under = new Map<string, number>()
  private outdone = new Map<string, number>()
  /** …and where somebody else wrote what was there already */
  private echo = new Map<string, Reg>()

  /** What is kept here from before the workbook was shared: deleted sheets by id, and values under
   *  `<node> <key>`. It serves this window's undo, and is in no file and no message. */
  private own = new Map<string, unknown>()
  keepBack(): void {
    this.own = new Map(Object.entries(this.attic))
    for (const [n, st] of Object.entries(this.stash)) for (const [k, e] of Object.entries(st)) if (k !== CM_GONE) this.own.set(`${n} ${k}`, e)
    this.lay.clear(); this.owed.clear(); this.gaveBack.clear() // (the steps of this window know it by themselves)
  }
  /**
   * A workbook that is shared for the first time starts from what it shows. What was typed and is read as something else now, or is not shown at all (beneath a lookup), is this
   * window's own, and so are defined names and measures that are gone: the steps of this window know them, and send them if they are taken back.
   */
  keepBeneath(): void {
    for (const at of [this.asTyped, this.stash]) for (const [n, l] of Object.entries(at)) {
      if (n[0] !== 'r') continue
      const sh = nodeSheet(n), t = tableOf(this.doc, sh), rid = Number(nodeTail(n)), i = t ? rleIndex(t.rids, rid) : -1
      for (const k of Object.keys(l)) {
        if (!isVKey(k)) continue
        const c = keyCol(k), col = t?.columns.find((x) => x.id === c) ?? { kind: this.stash[colNode(sh, c)]?.kind?.v as Column['kind'] } // (one that is deleted: as it was)
        if (keepsNone(col) || (at === this.asTyped && !(i >= 0 && t?.data[c] && plainly(readCell(t.data[c], i)) === plainly(l[k].v)))) delete l[k]
      }
      if (!Object.keys(l).length) delete at[n]
    }
    const doc = this.doc as unknown as Record<string, unknown>, regs = this.regs[DOC_NODE] ?? {}
    for (const k of Object.keys(regs)) { const [of, name] = [k.slice(0, k.indexOf('.')), k.slice(k.indexOf('.') + 1)]; const bag = doc[of]; if (k.includes('.') && !(typeof bag === 'object' && bag !== null && Object.hasOwn(bag, name))) delete regs[k] }
    this.cleared.clear(); this.unseen.clear(); this.revived.clear()
  }

  /** What was deleted is in nothing that leaves this window: no file, no invite, and not what somebody who joins is sent
   *  (§6.3). That there was such a sheet stays known, and which (`less`): who shows it again has it, or asks.
   *  `all`: for this window itself, with what it keeps back. `formulas`: with what is known beside them */
  toJSON(all = false, formulas = true): SyncStateJSON {
    const j = this.whole_(formulas), own = all ? [] : [...new Set([...Object.keys(this.attic), ...Object.keys(this.tombs).filter((n) => n[0] === 's').map(nodeSheet).filter((id) => this.hidden(id))])]
    return all ? j : withoutSheets(this.withoutText(j), own)
  }
  /** …nor is what was written in rows and columns that are deleted, in comments that are, or on an older version of a
   *  sheet (§6.5). Of each is said that there was something, and since which edit (`gaps`). */
  private withoutText(j: SyncStateJSON): SyncStateJSON {
    const stash: Record<string, Record<string, { v?: unknown; r: Reg }>> = {}, regs = { ...j.regs }, gaps = clone(this.gaps), pending: Record<string, Op[]> = {}
    const copied = new Set<string>()
    const gap = (n: string, k: string, r: Reg): void => {
      const g = gaps[n]?.[k], had = regs[n]?.[k]
      if (had && regNewer(had, r)) return // (written over since)
      if (had) { if (!copied.has(n)) { copied.add(n); regs[n] = { ...regs[n] } } delete regs[n][k] }
      // (of a dataset the row itself brings what the file had in it)
      if ((r[0] > 0 || (n[0] === 's' && isCvKey(k))) && !(g && regNewer(g, r))) (gaps[n] ??= {})[k] = clone(r)
    }
    for (const [n, st] of Object.entries(this.stash)) for (const [k, e] of Object.entries(st)) {
      if (this.own.get(`${n} ${k}`) === e) continue
      if (e.v === undefined || e.v === null || (k === CM_GONE && e.v === true)) (stash[n] ??= {})[k] = e; else gap(n, k, e.r)
    }
    for (const [n, l] of Object.entries(this.pending)) {
      const rest = this.forGood(n) ? l.flatMap((o): Op[] => {
        const at = cellsOf(o), r: Reg = [o.l, o.a], none = (v: unknown): boolean => v === null || v === undefined
        // (each value as old as it is where it was taken in: `applyCell`)
        const each = o.op === 'cell' ? stampsOf(o) : null
        at.forEach(([m, k, v], i) => { if (!none(v)) gap(m, k, each?.[i] ?? r) })
        // (that something was cleared says nothing of what it was, and nobody gives it who is asked)
        if (at.length) return without(o, none)
        // (that a row or a column was put in is kept, or it would be missing; what is in it is asked for)
        if (o.op === 'rins' && o.vals) {
          for (const [c, v] of Object.entries(o.vals)) o.rids.forEach((x, i) => { if (v[i] !== null && v[i] !== undefined) gap(rowNode(o.sh, x), vKey(c), r) })
          return [{ ...o, vals: Object.fromEntries(Object.keys(o.vals).map((c) => [c, o.rids.map(() => null)])) }]
        }
        if (o.op === 'ins' && o.n[0] === 'c') {
          const { id, type, ...text } = o.node as Column
          for (const k of Object.keys(text)) gap(o.n, k, r)
          return [{ ...o, node: { id, type, name: id } as Column }]
        }
        return o.op === 'ins' ? [] : [o]
      }) : l
      if (rest.length) pending[n] = rest
    }
    const typed = Object.fromEntries(Object.entries(j.asTyped ?? {}).flatMap(([n, m]) => {
      const t = tableOf(this.doc, nodeSheet(n)), l = t && !this.dead(n) && rleHas(t.rids, Number(nodeTail(n))) ? Object.entries(m).filter(([k]) => t.columns.some((c) => c.id === keyCol(k)) && !stash[n]?.[k]) : []
      return l.length ? [[n, Object.fromEntries(l.map(([k, e]) => [k, e.as ? { ...e, as: this.named_(e.as, [e.v], e.r) } : e]))] as const] : []
    }))
    for (const [n, l] of Object.entries(pending)) pending[n] = l.map((o) => this.unnamed(o))
    const lost = j.lost && Object.fromEntries(Object.entries(j.lost).filter(([n]) => !this.dead(n)))
    for (const n of copied) if (!Object.keys(regs[n]).length) delete regs[n]
    const { pending: _p, lost: _l, gaps: _g, asTyped: _t, ...rest } = j
    return { ...rest, ...(Object.keys(typed).length ? { asTyped: typed } : {}), regs, stash, ...(Object.keys(pending).length ? { pending } : {}), ...(lost && Object.keys(lost).length ? { lost } : {}), ...(Object.keys(gaps).length ? { gaps } : {}) } as SyncStateJSON
  }
  /** What waits here waits for something deleted, or for another version of a sheet that is here */
  private forGood(n: string): boolean { return n[0] === 's' ? this.doc.sheets.some((s) => shNode(s.id) === n) : (n[0] === 'r' || n[0] === 'c') && (this.dead(n) || this.doc.sheets.some((s) => s.kind === 'canvas' && s.id === nodeSheet(n))) }

  private gaps: Record<string, Record<string, Reg>> = {}
  /** …where the lines are back: this copy asks for it (session.ts `want`). `mine`: by an undo of this window */
  private wanted = new Map<string, { n: string; k: string; r: Reg; mine: boolean }>()
  /** values that an insert put an end to, for somebody who put the lines back without them */
  private past = new Map<string, Parked>()
  private gapsDue = false
  get wants(): Array<[string, string, Reg]> { return [...this.wanted.values()].map((w) => [w.n, w.k, w.r]) }
  private checkGaps(doc: DashDoc): void {
    if (!this.gapsDue) return
    this.gapsDue = false
    const cx = this.cx()
    this.wanted = new Map([...this.wanted].filter(([, w]) => this.gaps[w.n]?.[w.k]))
    for (const [n, m] of Object.entries(this.gaps)) {
      for (const [k, r] of Object.entries(m)) {
        const at = `${n}\u0000${k}`, sh = nodeSheet(n), s = doc.sheets.find((x) => x.id === sh), reg = this.reg(n, k), had = this.wanted.get(at)
        const g = this.gave.get(n) ?? (n[0] === 'r' ? this.gave.get(colNode(sh, keyCol(k))) : undefined), mine = !!g && [n, n[0] === 'r' ? colNode(sh, keyCol(k)) : n].some((x) => { const b = this.births[x]; return !!b && cmpReg(b, g.r) === 0 })
        // (a row that is put in says nothing of a column that it does not name)
        const since = [n[0] === 'r' && isVKey(k) && !this.rowNames(n, keyCol(k)) ? undefined : this.births[n], this.withSheet(n), n[0] === 'r' ? this.births[colNode(sh, keyCol(k))] : undefined].some((b) => !!b && regNewer(b, r))
        // (written since, put in anew by somebody who had it, or given back)
        if ((reg && !regNewer(r, reg) && !(mine && !regNewer(reg, [g!.l, this.actor]))) || (since && !mine)) { if (since && (!reg || regNewer(r, reg)) && !(this.births[n] && cmpReg(this.births[n], r) === 0)) this.setReg(n, k, clone(r)); delete m[k]; this.wanted.delete(at); continue }
        if (!s) continue
        const here = this.isHere(s, n, k, cx)
        // (what the file, or the version, had there without a stamp of its own is there again)
        if (here && isCvKey(k) && n[0] === 's' && !reg && cmpReg(this.auth(n, k), r) === 0 && this.shownAt(s as CanvasSheet, k, cx)) { delete m[k]; this.wanted.delete(at); continue }
        if (here) this.wanted.set(at, { n, k, r, mine: had?.mine || mine || this.undone })
      }
      if (!Object.keys(m).length) delete this.gaps[n]
    }
  }
  private shownAt(s: CanvasSheet, k: string, cx: Codec): boolean {
    const at = this.where(s.id, k, cx)
    if (at === null) return false
    if (k[0] === 'w' || k[0] === 'h') return (k[0] === 'w' ? s.cols : s.rows)?.[at] !== undefined
    const v = halfOf(k, s.cells[at])
    return v !== null && v !== undefined
  }
  /** an undo of this window is being made */
  private undone = false
  /** Is the line of a register there, and the sheet as it was? */
  private isHere(s: Sheet | undefined, n: string, k: string, cx: Codec): boolean {
    const sh = nodeSheet(n)
    if (!s) return false
    return isCmNode(n) ? this.stash[n]?.[CM_GONE]?.v !== true
      : n[0] === 'r' ? s.kind === 'table' && rleHas(s.rids, Number(nodeTail(n))) && s.columns.some((c) => c.id === keyCol(k))
        : n[0] === 'c' ? s.kind === 'table' && s.columns.some((c) => colNode(sh, c.id) === n)
          : isCvKey(k) ? s.kind === 'canvas' && this.where(sh, k, cx) !== null : true
  }
  /** Of what somebody asks for, what this copy has. Only of lines that are back here too: what is deleted is told to
   *  nobody. (`asked`: the rest, for when they are.) */
  give(list: unknown, asked?: Map<string, [string, string, Reg]>): Given[] {
    if (!Array.isArray(list)) return []
    const out: Given[] = []
    const seen = new Set<string>(), cx = this.cx()
    let live: Theirs | null = null
    for (const e of list.slice(0, 20_000)) {
      if (!Array.isArray(e) || typeof e[0] !== 'string' || typeof e[1] !== 'string' || !Array.isArray(e[2]) || e.some((x) => typeof x === 'string' && isUnsafeKey(x))) continue
      const [n, k, r] = e as [string, string, Reg], own = this.own.get(`${n} ${k}`), id = `${n}\u0000${k}\u0000${r}`
      if (seen.has(id)) continue
      seen.add(id)
      const sheet = this.doc.sheets.find((s) => s.id === nodeSheet(n))
      if (!this.isHere(sheet, n, k, cx)) { if (asked && asked.size < 50_000) asked.set(id, [n, k, r]); continue }
      const same = (x: { v?: unknown; r: Reg } | undefined): boolean => !!x && x !== own && x.v !== undefined && cmpReg(x.r, r) === 0
      const kept = Object.hasOwn(this.stash, n) && Object.hasOwn(this.stash[n], k) ? this.stash[n][k] : undefined, was = this.past.get(`${n} ${k}`)
      // (what is there now is another insert's; a row that is put in says nothing of a column that it does not name)
      const anew = n[0] !== 's' && [...(n[0] === 'r' && isVKey(k) && !this.rowNames(n, keyCol(k)) ? [] : [n]), n[0] === 'r' ? colNode(nodeSheet(n), keyCol(k)) : n].some((x) => !!this.births[x] && regNewer(this.births[x], r)) || (n[0] !== 's' && !!this.withSheet(n) && regNewer(this.withSheet(n)!, r))
      // (what came with its row or column is as old as that, also when something older is known of it)
      const at = Object.hasOwn(this.regs, n) && this.regs[n][k], came = n[0] === 'c' || n[0] === 'r' ? this.births[n] : undefined
      const said = at && !(came && regNewer(came, at) && (n[0] === 'c' || !isVKey(k) || this.rowNames(n, keyCol(k)))) ? at : came
      const x: Parked | undefined = same(kept) ? kept : same(was) ? was : this.notHere(n, k, r) ? undefined /* (what stands there is not it: this copy asks for the same) */ : !anew && said && cmpReg(said, r) === 0 && !kept || (!kept && n[0] === 's' && isCvKey(k) && cmpReg(this.auth(n, k), r) === 0)
        ? isVKey(k) ? (() => { const t = tableOf(this.doc, nodeSheet(n)), i = t ? rleIndex(t.rids, Number(nodeTail(n))) : -1; return t && i >= 0 && t.data[keyCol(k)] ? this.standing(t, keyCol(k), i) : undefined })()
          : { r, v: isCmNode(n) ? remotePart(this.doc, this.stash, n, k, r).v : n[0] === 'c' ? this.kept(n, k, (localNode(this.doc, n) as Record<string, unknown> | undefined)?.[k])
            : (live ??= new Theirs(this.doc, this.toJSON(true))).value(n, k) } : undefined
      const is = x?.v, as = x?.as && this.named_(x.as, [is], x.r)
      // (…and of when it is, if an undo has put it back: whoever asks may know that it was taken back since)
      const old = isVKey(k) && n[0] === 'r' ? this.ageOf(n, k) : undefined, age = old && cmpReg(old, r) !== 0 && at && cmpReg(at, r) === 0 ? [old[0], old[1]] as Reg : undefined
      // (that the cell is empty is an answer too, of whoever holds that very edit and lacks nothing there itself: or whoever asks shows what was there before, for good)
      const empty = (is === undefined || is === null) && !!x && isVKey(k) && n[0] === 'r' && !!at && cmpReg(at, r) === 0
      if (empty) out.push([n, k, [r[0], r[1]], null, ...(age ? [null, null, age] as const : [] as const)])
      else if (is !== undefined && is !== null) out.push([n, k, [r[0], r[1]], clone(is), ...(age ? [x?.in ?? null, as ?? null, age] as const : as ? [null, as] as const : x?.in ? [x.in] as const : [] as const)])
    }
    return out
  }
  /** What somebody gave of what this copy asked for. True when something came of it; `returned` has more. */
  receive(doc: DashDoc, list: unknown): ApplyResult {
    const res: ApplyResult = { changed: false, structure: false }
    if (!Array.isArray(list)) return res
    const ops: Op[] = [], cells: Array<[string, string, unknown, Reg]> = [], ages: Array<[string, { r: Reg; o: Reg }]> = []
    for (const e of list.slice(0, 20_000)) {
      if (!Array.isArray(e) || typeof e[0] !== 'string' || typeof e[1] !== 'string' || !Array.isArray(e[2])) continue
      const [n, k, r, v, type, names, age] = e as Given, at = `${n}\u0000${k}`, w = this.wanted.get(at)
      if (!w || cmpReg(w.r, r) !== 0) continue
      // (it was taken back, and who answers has not heard of that: no answer, somebody else may have it)
      if (age && isStamp(age, MAX_L) && isVKey(k) && n[0] === 'r' && this.withdrawn.has(nodeSheet(n), keyCol(k), Number(nodeTail(n)), age)) continue
      const op = opOf(n, k, v, w.r, { in: type ?? undefined, as: names ?? undefined })
      if (!op || isUnsafeOp(op) || !validOp(op)) continue
      this.wanted.delete(at)
      if (age && isStamp(age, MAX_L) && !regNewer([age[0], age[1]], w.r) && isVKey(k) && n[0] === 'r') ages.push([`${n} ${k}`, { r: w.r, o: [age[0], age[1]] }])
      delete this.gaps[n]?.[k]
      if (this.gaps[n] && !Object.keys(this.gaps[n]).length) delete this.gaps[n]
      const g = this.gave.get(n) ?? (n[0] === 'r' ? this.gave.get(colNode(nodeSheet(n), keyCol(k))) : undefined)
      if (g && !isCmNode(n)) this.late.push({ op, g }); else if (n[0] === 's' && isCvKey(k)) cells.push([n, k, v, w.r]); else ops.push(op)
    }
    if (ops.length && this.mine.size) this.look = true // (what this person typed may be newer than what has come)
    if (ops.length || cells.length) this.whole(doc, () => {
      this.giveCells(doc, ops, res)
      // (…as old as whoever gave it says)
      for (const [at, x] of ages) { const i = at.indexOf(' '), r = this.reg(at.slice(0, i), at.slice(i + 1)); if (r && cmpReg(r, x.r) === 0) this.aged.set(at, x) }
      const placing = new Map<string, Placing>()
      for (const [n, k, v, r] of cells) { const sh = nodeSheet(n), b = placing.get(sh) ?? this.placing(doc, sh); placing.set(sh, b); if (b.sheet) this.place(b, k, v, r, 'lost') }
      for (const b of placing.values()) this.write(doc, b, res)
      this.finish(doc)
    })
    return res
  }
  /** Values that were taken from their registers, put back. One that came with its row has the row's own stamp. */
  private giveCells(doc: DashDoc, ops: readonly Op[], res: ApplyResult): void {
    this.given = true
    this.buriedNow ||= ops.some((o) => o.op === 'cell' && !!this.tombs[rowNode(o.sh, o.rids[0])]) // (it may be the name of a record that is back)
    try { for (const o of ops) this.applyEffect(doc, o, res) } finally { this.given = false }
  }
  private given = false
  private finish(doc: DashDoc): void {
    this.reconcileParked(doc)
    this.readAgain(doc)
    this.rematerialize(doc)
    this.hideNow(doc)
    this.writeLines(doc)
    this.snapRids(doc)
  }
  /** Nobody has it: what an undo of this window could not bring back, as cells, by sheet. It is asked for again when somebody comes. */
  unmet(): Array<{ sheet: string; cells: string[] }> {
    const by = new Map<string, Set<string>>(), cx = this.cx()
    for (const w of this.wanted.values()) {
      if (!w.mine) continue
      w.mine = false
      const id = nodeSheet(w.n), s = this.doc.sheets.find((x) => x.id === id)
      if (!s) continue
      const col = (c: string): string => (s.kind === 'table' ? s.columns.find((x) => x.id === c)?.name : undefined) ?? c
      const at = isCmNode(w.n) ? '' : w.n[0] === 'r' && s.kind === 'table' ? `${col(keyCol(w.k))} ${rleIndex(s.rids, Number(nodeTail(w.n))) + 1}` : w.n[0] === 'c' ? col(nodeTail(w.n)) : isCvKey(w.k) ? this.where(id, w.k, cx) ?? '' : ''
      ;(by.get(s.name) ?? by.set(s.name, new Set()).get(s.name)!).add(at)
    }
    return [...by].map(([sheet, l]) => ({ sheet, cells: [...l].filter(Boolean) }))
  }
  private whole_(formulas = true): SyncStateJSON {
    const cx = this.cx()
    if (this.doc && formulas) for (const s of [...this.doc.sheets, ...Object.values(this.attic)]) { // (what is known of a cell that is not there now goes with it)
      const l = s.kind === 'canvas' ? this.lost[shNode(s.id)] : undefined
      for (const k of Object.keys(l ?? {})) if (isCvKey(k)) { const at = this.where(s.id, k, cx); if (at === null || !(s as CanvasSheet).cells[at]) this.note(shNode(s.id), k, undefined) }
    }
    const gone = this.lines.toJSON()
    for (const x of [...this.doc.sheets, ...Object.values(this.attic)]) if (x.kind === 'canvas' && x.lines) delete gone[x.id]
    return {
      v: SYNC_V,
      lamport: this.lamport,
      vv: this.vv,
      regs: this.regs,
      pos: this.pos,
      births: this.births,
      tombs: this.tombs,
      rpos: this.rpos,
      rnamed: this.rnamed,
      base: this.base,
      stash: this.stash,
      ...(Object.keys(this.gaps).length ? { gaps: this.gaps } : {}),
      ...this.typedOut(),
      ...(Object.keys(this.born).length ? { born: this.born } : {}),
      ...(Object.keys(this.attic).length ? { attic: this.attic } : {}),
      ...(Object.keys(this.backs).length ? { backs: this.backs } : {}),
      ...(this.mvs.length ? { mvs: this.lastMoves() } : {}),
      ...this.undosOut(),
      ...this.knewOut(),
      ...(this.aged.size ? this.agesOut() : {}),
      ...(this.thin.size || this.missing.length ? { thin: [...new Set([...this.thin, ...this.missing])] } : {}),
      ...(this.partial ? { cut: 1 } : {}),
      ...(this.origin ? { o: this.origin } : {}),
      ...(Object.keys(this.pending).length ? { pending: this.pending } : {}),
      ...(Object.keys(gone).length ? { lines: gone } : {}),
      ...(this.hid.plain ? {} : { hid: this.hid.toJSON() }),
      ...(Object.keys(this.want).length ? { want: { ...this.want } } : {}),
      ...(formulas && Object.keys(this.lost).length ? { lost: packLost(this.lost) } : {}),
    }
  }

  static fromJSON(actor: string, j: SyncStateJSON, doc?: DashDoc): DashSync {
    const s = new DashSync(actor)
    if (!j || j.v !== SYNC_V) return s // unreadable state: rejoin as a fresh adopt
    // (our own: where the steps have brought it, as long as there is room to go on)
    s.lamport = Number.isSafeInteger(j.lamport) && j.lamport >= 0 && j.lamport <= MAX_L - 2 ** 40 ? j.lamport : heard(j.lamport)
    s.vv = j.vv ?? {}
    s.cameTo(j)
    s.seq = s.vv[actor] ?? 0
    s.regs = j.regs ?? {}
    s.pos = j.pos ?? {}
    s.births = j.births ?? {}
    s.tombs = j.tombs ?? {}
    s.rpos = j.rpos ?? {}
    s.rnamed = j.rnamed ?? {}
    s.base = j.base ?? {}
    s.stash = j.stash ?? {}
    s.gaps = clone(j.gaps ?? {})
    s.gapsDue = !!j.gaps
    s.asTyped = clone(j.asTyped ?? {})
    s.born = j.born ?? {}
    s.attic = j.attic ?? {}
    s.backs = j.backs ?? {}
    s.partial = !!j.cut
    for (const o of Array.isArray(j.mvs) ? j.mvs.slice(-MOVES_KEPT) : []) if (isKeptMove(o) && s.moved(o)) s.heardMoves.set(moveId(o), { seq: 0, l: -1 })
    s.undosIn(j.undos, s.vv)
    s.takenBy(j.taken, s.vv)
    s.mineDue = Array.isArray(j.mine) ? j.mine : null
    s.knewIn(j.knew)
    for (const id of Array.isArray(j.thin) ? j.thin : []) s.suspect(id)
    s.origin = j.o
    s.pending = j.pending ?? {}
    s.begin(Lines.fromJSON(j.lines))
    s.lost = unpackLost(j.lost, doc && { sheets: [...doc.sheets, ...Object.values(j.attic ?? {})] })
    s.want = { ...j.want }
    s.hid = Lines.fromJSON(j.hid)
    s.agesIn(j.ages)
    return s
  }

  /**
   * The room's document with our own edits made again on top of it: what every
   * other copy holds once it has them. Both arguments are taken over.
   *
   * This is how a copy that was away comes back (session.ts). Merging two states
   * has to work out what happened from what is left; this makes the same edits
   * through the same code as the copies that were there.
   */
  static replay(actor: string, rdoc: DashDoc, rstate: SyncStateJSON, log: Op[]): { doc: DashDoc; state: DashSync } {
    const state = DashSync.fromJSON(actor, rstate, rdoc)
    state.adopt(rdoc)
    state.replaying = true
    state.apply(rdoc, log)
    state.replaying = false
    state.settle(rdoc)
    state.seq = state.vv[actor] ?? 0
    return { doc: rdoc, state }
  }
  /** our own ops are news to the document being rebuilt */
  private replaying = false

  // --- adoption ------------------------------------------------------------

  /**
   * Adopt a document that has never synced: deterministic pos keys from the
   * current array order (two readers of one file derive the same keys) with
   * the null register [0,''] that loses to every real op.
   *
   * ROWS GET NOTHING, and that is the whole scaling decision. Their order is
   * the file's own `rids`, which every replica of that file already agrees on,
   * so an untouched row costs zero bytes of sync state.
   */
  adopt(doc: DashDoc): void { this.whole(doc, () => this.adoptAll(doc)) }
  private adoptAll(doc: DashDoc): void {
    this.doc = doc
    this.readLinesOf(doc)
    const ns = doc.sheets.length
    doc.sheets.forEach((s, i) => {
      const sn = shNode(s.id)
      if (!this.pos[sn]) this.pos[sn] = { p: DOC_NODE, o: spreadKey(i, ns), r: [0, ''] }
      if (s.kind !== 'table') return
      // the baseline sequence: what every replica of THIS file agrees the row
      // order was before anybody edited it
      this.base[s.id] ??= clone(s.rids)
      this.seedColumnPos(s)
    })
    this.mineIn(doc)
    this.snapRids(doc)
    // (a file made by hand may have two of one name; its formulas read the first tab)
    const seen = doc.sheets.filter((s) => !this.hidden(s.id))
    if (new Set(seen.map((s) => String(s.name).toLowerCase())).size < seen.length) this.rename(doc, owners(seen, doc.sheets.filter((s) => this.hidden(s.id))))
  }

  /**
   * Give a table sheet's columns their deterministic order keys.
   *
   * Every replica must do this for every sheet it ever holds, however the
   * sheet arrived — from the file, from a peer's insert, or from a snapshot.
   * Miss one and the column order stops being a function of the keys: the
   * replica that MINTED an addColumn keeps the store's array position while
   * everyone else sorts by keys the payload's columns never got, and the two
   * show the same columns in different orders.
   */
  private seedColumnPos(sheet: Sheet): void {
    if (sheet.kind !== 'table') return
    const sn = shNode(sheet.id)
    const n = sheet.columns.length
    sheet.columns.forEach((c, j) => {
      const cn = colNode(sheet.id, c.id)
      if (!this.pos[cn]) this.pos[cn] = { p: sn, o: spreadKey(j, n), r: [0, ''] }
    })
  }

  /**
   * Refresh the row-order shadow, and drop an override overlay that has been
   * emptied.
   *
   * `cells: {}` is not a state the document should ever be in: an empty
   * overlay is the absence of an overlay. It arises because `setOverrides`'s
   * INVERSE only carries `dropEmpty` when the container did not exist before
   * the patch, so undoing the removal of the last override leaves the empty
   * object behind — on the undoing replica alone, since every peer receives
   * the op through a path that always drops it. A twelve-byte difference in
   * the saved file, and a diverged fingerprint. (The real fix is one flag in
   * store.ts; see docs/dash-collab.md.)
   */
  private snapRids(doc: DashDoc): void {
    const seen = new Set<string>()
    for (const s of doc.sheets) {
      if (s.kind !== 'table') continue
      seen.add(s.id)
      if (s.cells && !Object.keys(s.cells).length) delete s.cells
      // The watermark joins here, on every settle point, because it is
      // document data that a plain monotonic counter cannot converge — see
      // settleWatermark.
      settleWatermark(s, this.births)
      this.rids[s.id] = clone(s.rids)
    }
    for (const id of Object.keys(this.rids)) if (!seen.has(id)) delete this.rids[id]
  }

  // --- local op minting ----------------------------------------------------

  private stamp(): OpBase {
    this.lamport++
    this.seq++
    this.vv[this.actor] = this.seq
    return { a: this.actor, s: this.seq, l: this.lamport }
  }

  /**
   * Mint ops for patches the store is ABOUT TO APPLY.
   *
   * Pre-apply, deliberately, and it is the one ordering subtlety in this file:
   * a delete has to read what it displaces (the row's registered cell values
   * park in the stash so a later resurrection can lose to them) and a delete's
   * `prev` anchors have to be read before the rows go. Everything else is
   * indifferent. The engine keeps its own run-length row shadow so it never
   * needs to look at a post-state.
   */
  local(doc: DashDoc, patches: Patch[]): Op[] {
    this.readNow()
    // (a name is all that is written of a new name: `rename` works out the formulas, here as everywhere)
    const said = patches.filter((p) => !('follows' in p))
    if (said.length < patches.length) patches.splice(0, patches.length, ...said)
    // What the store will refuse is refused before anything is noted: a cell of a step that was not made must not
    // count as written, or what a colleague writes there is taken for the older of the two.
    if (patches.length > 1 && patches.some((p) => p.op === 'setColumn' && p.patch.type !== undefined)) {
      const on = new Set(patches.flatMap((p) => ('sheet' in p && typeof p.sheet === 'string' ? [p.sheet] : 'id' in p ? [p.id] : [])))
      const trial = { ...ownLists(doc), sheets: doc.sheets.map((s) => (on.has(s.id) ? light(s) : s)) }
      for (const p of patches) applyPatch(trial, structuredClone(p))
    }
    this.free(doc, patches)
    this.ends = new Map()
    for (const p of patches) if (p.op === 'setColumn') { const n = colNode(p.sheet, p.col); if ('kind' in p.patch) this.kindOf_(n, { ...tableOf(doc, p.sheet)?.columns.find((c) => c.id === p.col), ...this.ends.get(n) }, p.patch as Partial<Column>); const { type: _t, ...rest } = p.patch as Partial<Column>; this.ends.set(n, { ...this.ends.get(n), ...rest }) } // (a type with its values counts from its own turn on: what an undo writes before it is of the type before)
    const ops: Op[] = []
    // Every patch in the batch is minted against the PRE-batch doc, so the
    // sheet list is the one structure whose intermediate states matter here:
    // two sheets added in one commit must each be keyed against the list as it
    // stands when the store splices it, or both get the same order key and
    // peers tie-break them by id while the author keeps the spliced order. A
    // shadow of the ids, advanced by the setSheet / reorderSheets arms exactly
    // as applyPatch advances the real list, is that running state.
    // scripts/test-dash-sheetsync.ts.
    //
    // But for a commit that moves lines or sheets AND does something else, no
    // shadow of one thing is enough: addresses from before it and lines from the
    // middle of it do not go together. That one is minted against a copy, to which
    // each patch is applied in turn (§6.9b, rule 8).
    this.namesSeen = undefined
    this.viewsSeen = undefined
    this.batchSheets = doc.sheets.map((s) => s.id)
    this.remade = patches.length > 1 ? new Set(patches.flatMap((p) => (p.op === 'setColumn' ? [`${p.sheet} ${p.col}`] : []))) : null
    this.goes = patches.length > 1 ? new Set(patches.flatMap((p) => (p.op === 'removeColumn' ? [`${p.sheet} ${p.col}:`] : p.op === 'deleteRows' ? p.rids.map((x) => `${p.sheet} ${x}`) : []))) : null
    this.cmBatch = patches.length > 1 ? new Map() : null
    this.hidWas.row.clear()
    this.hidWas.col.clear()
    const real = doc.sheets.slice(), attic = { ...this.attic }
    doc.sheets.push(...Object.values(attic))
    const turns = patches.length > 1 && (patches.some((p) => p.op === 'shiftCanvas' || p.op === 'sortCells' || p.op === 'setSheet') || twice(patches))
    this.claimed = patches.length > 1 && !turns ? new Set() : null
    this.doc = doc
    const seq = this.seq
    this.wrote.clear()
    this.began = { l: this.lamport + 1, roots: this.roots() }
    this.bind(doc, ops, patches)
    this.priors = new Map()
    this.wholes = new Set()
    this.healed.clear()
    this.named = patches.some((p) => isName(p) || p.op === 'setSheet' || p.op === 'reorderSheets' || ofColumns(p)) ? this.names() : null
    this.after = columnsAfter(doc, patches)
    this.renamed = this.naming(patches, attic)
    this.newNames = this.renamed.flatMap((s) => (s.back ? [] : [s.id]))
    this.asNow(patches)
    this.bindWith(doc, patches)
    const view = this.doc = turns ? { ...ownLists(doc), sheets: doc.sheets.map(light) } : doc
    let left = patches.length
    this.asKind = new Map()
    for (const p of patches) if (p.op === 'setColumn' && 'kind' in p.patch) {
      const l = patches.flatMap((q) => ((q.op === 'setCells' || q.op === 'setColumn') && q.sheet === p.sheet && q.col === p.col ? [q] : []))
      if (this.kindly(doc, p.sheet, p.col, l)) this.asKind.set(`${p.sheet} ${p.col}`, l)
    }
    const one = (p: Patch): void => { this.localOne(view, p, ops); if (--left && turns) this.ahead(view, p) }
    try {
      // a name first: the formulas that say it are read by it
      for (const p of patches) if (isName(p)) one(p)
      for (const p of patches) if (!isName(p)) one(p)
      if (this.undoing) this.keptBeneath(doc, patches, ops)
    } catch (err) {
      // none of these is sent, so none may keep its number: everybody would wait for it
      this.seq = seq
      if (seq) this.vv[this.actor] = seq; else delete this.vv[this.actor]
      this.attic = attic
      throw err
    } finally {
      this.doc = doc
      doc.sheets.splice(0, doc.sheets.length, ...real)
      this.claimed = null
      this.batchSheets = null
      this.cmBatch = null
      this.namesSeen = undefined
      this.ends.clear()
      this.mints.clear() // (an edit that is made again (`returned`) is about the column as it is then)
      this.renamed = null
      this.after = null
      this.prior = null
      this.gives.clear()
      if (this.giving) for (const g of this.gave.values()) if (g.hv === this.giving.hv) g.l = this.lamport
      this.giving = null
      this.undone ||= !!this.undoing
      this.undoing = null
    }
    return ops
  }
  /** A tab given a name that another has gets the next one that is free, and has it for good: what becomes of
   *  the other says nothing about it. (Two at the same moment: `apart`.) */
  private free(doc: DashDoc, patches: Patch[]): void {
    if (patches.some((p) => p.op === 'setColumn' && 'name' in p.patch)) this.freeColumns(doc, patches)
    const low = (n: unknown): string => String(n).toLowerCase(), by = new Map(doc.sheets.map((s) => [s.id, low(s.name)])), named = new Set<string>()
    const of = (p: Patch): [string, string | null] | null => (isName(p) ? [p.sheet, p.props.name as string] : p.op === 'setSheet' && !(p as { und?: boolean }).und ? [p.id, p.sheet ? String(p.sheet.name) : null] : null)
    // (what there is in the end counts: another may be going, or getting a name of its own, in this very commit)
    for (const p of patches) { const x = of(p); if (!x) continue; if (x[1] === null) by.delete(x[0]); else { by.set(x[0], low(x[1])); named.add(x[0]) } }
    if (!named.size || new Set(by.values()).size === by.size) return
    const taken = new Set([...by].flatMap(([id, n]) => (named.has(id) ? [] : [n])))
    patches.forEach((p, i) => {
      const x = of(p)
      if (!x || x[1] === null || by.get(x[0]) !== low(x[1])) return
      let to = x[1]
      for (let k = 2; taken.has(low(to)); k++) to = `${x[1]} (${k})`
      taken.add(low(to))
      if (to !== x[1]) patches[i] = isName(p) ? { ...p, props: { name: to } } : { ...p, sheet: { ...(p as { sheet: Sheet }).sheet, name: to } } as Patch
    })
  }
  /** A column too, with a figure after it, as in Excel: "Amount2". Taken is also a defined
   *  name that a formula of the dataset uses: it would mean the column from now on. */
  private freeColumns(doc: DashDoc, patches: Patch[]): void {
    patches.forEach((p, i) => {
      if (p.op !== 'setColumn' || typeof p.patch.name !== 'string') return
      const t = tableOf(doc, p.sheet), me = t?.columns.find((c) => c.id === p.col), name = p.patch.name.trim(), low = name.toLowerCase()
      if (!t || !me || low === me.name.trim().toLowerCase()) return
      const cols = columnsAfter(doc, patches.slice(0, i))?.get(t.id)?.columns ?? t.columns, taken = new Set(cols.filter((c) => c.id !== p.col).map((c) => c.name.trim().toLowerCase()))
      const names = new Set(Object.keys(doc.names ?? {}).map((n) => n.toLowerCase()))
      if (names.size) for (const c of Object.values(t.cells ?? {})) if (typeof c?.f === 'string') mapNames(c.f, (w) => { const k = w.toLowerCase(); if (names.has(k) && !cols.some((x) => x.id.toLowerCase() === k)) taken.add(k); return w })
      let to = name
      for (let k = 2; taken.has(to.toLowerCase()); k++) to = `${name}${k}`
      if (to !== name) patches[i] = { ...p, patch: { ...p.patch, name: to } }
    })
  }
  /** the columns of datasets as this commit leaves them */
  private after: Map<string, Pick<Named, 'columns' | 'tableName'>> | null = null
  /** the names that a commit gives, or shows again */
  private naming(patches: Patch[], attic: Record<string, Sheet>): Coming[] {
    return patches.flatMap((p): Coming[] => {
      if (isName(p)) return [{ id: p.sheet, name: p.props.name as string }]
      if (p.op !== 'setSheet' || !p.sheet) return []
      if (!(p as { und?: boolean }).und) return [{ ...tableIn(p.sheet), id: p.id, name: p.sheet.name, kind: p.sheet.kind, put: true }]
      return attic[p.id] ? [{ ...tableIn(attic[p.id]), id: p.id, name: this.called(attic[p.id]), kind: attic[p.id].kind, put: true, back: true }] : [] // (under the name it has)
    })
  }
  /** who had which name before this commit, when it changes that */
  private named: SheetNames | null = null
  /** places that name a sheet there was not (`LOOSE`) */
  private loose = new Set<string>()
  /** There is a sheet of that name now, and this person goes on working with it: say so, for everybody,
   *  before anything else is done to it. */
  private bind(doc: DashDoc, ops: Op[], patches: Patch[]): void {
    if (!this.loose.size) return
    // (not to a sheet that an undo is taking the name from)
    const off = new Set(this.prior ? patches.flatMap((p) => (isName(p) ? [p.sheet] : p.op === 'setSheet' ? [p.id] : [])) : [])
    const cx = this.cx(), names = this.names()
    for (const at of [...this.loose]) {
      const i = at.indexOf(' '), node = at.slice(0, i), key = at.slice(i + 1), lost = this.lost[node]?.[key]
      if (lost === undefined || !isLoose(lost)) { this.loose.delete(at); continue }
      const kind = this.kindOf(node, key), self = this.self(node)
      if (!cx.binds(lost, key === 'steps' ? names.from!(self) ?? '' : self, (id) => off.has(id))) continue
      const s = doc.sheets.find((x) => x.id === self)
      if (kind === 'name') {
        const k = key.slice('names.'.length), d = doc.names?.[k], e = d && cx.encName(d)
        if (!d) { this.loose.delete(at); continue }
        const o: SetOp = { ...this.stamp(), op: 'set', k: key, v: e }
        this.note(node, key, cx.decName(e).lost ? e : undefined)
        this.setReg(DOC_NODE, key, [o.l, o.a])
        ops.push(o)
      } else if (kind === 'cell' && s) {
        if (this.hidden(self)) continue // (when it is back)
        const row = node[0] === 'r', a1 = row ? `${keyCol(key)}:${nodeTail(node)}` : cx.addr(self, cvAddr(key)), c = a1 === null ? undefined : (s as { cells?: Record<string, object> }).cells?.[a1]
        if (!c) { this.loose.delete(at); continue }
        // (the text says a place in that sheet as it is; what else is known of it goes along)
        const e = cx.encCell(c, self, Object.fromEntries(Object.entries(lost as LostCell).map(([f, l]) => [f, cx.unbound(l!)])), ofCell(node, key))
        this.note(node, key, cx.decCell(e, self, ofCell(node, key)).lost)
        const base = this.stamp(), o = (row ? { ...base, op: 'ovr', sh: self, keys: [a1!], v: [e], m: [1] } : { ...base, op: 'cvc', sh: self, keys: [cvAddr(key)], v: [e], m: [1] }) as Op
        this.setReg(node, key, [o.l, o.a])
        const named = [...blocksIn(o)].filter((b) => this.blocks.has(b))
        ops.push(named.length ? { ...o, b: named } : o)
      } else if (kind === 'prop' && s) {
        const v = readField(s, key), col = key.startsWith('formula:'), n = col ? colNode(self, key.slice(8)) : node, k = col ? 'formula' : key
        if (v === undefined) { this.loose.delete(at); continue }
        const e = cx.encProp(self, key, v), o: SetOp = { ...this.stamp(), op: 'set', n, k, v: clone(e) }
        this.note(node, key, cx.decProp(self, key, e).lost ? e : undefined)
        this.setReg(n, k, [o.l, o.a])
        ops.push(o)
      } else this.loose.delete(at)
    }
  }
  /** …and when it is this commit that gives a sheet such a name, the formulas are part of it: taken
   *  back, they name a sheet there is not again. */
  private bindWith(doc: DashDoc, patches: Patch[]): void {
    const new_ = new Set((this.renamed ?? []).flatMap((s) => (s.back ? [] : [s.name.toLowerCase()])))
    this.binds.clear()
    if (!this.loose.size || !new_.size) return
    const cx = this.cx()
    for (const at of this.loose) {
      const i = at.indexOf(' '), node = at.slice(0, i), key = at.slice(i + 1), lost = this.lost[node]?.[key], self = this.self(node)
      if (lost === undefined || this.kindOf(node, key) !== 'cell' || !looseIn(lost).some((n) => new_.has(n.toLowerCase()))) continue
      if (patches.some((p) => p.op === 'setSheet' && p.id === self)) continue // (it is put in whole, or goes)
      const row = node[0] === 'r', a1 = row ? `${keyCol(key)}:${nodeTail(node)}` : cx.addr(self, cvAddr(key)), c = a1 === null || this.hidden(self) ? undefined : (doc.sheets.find((s) => s.id === self) as { cells?: Record<string, object> } | undefined)?.cells?.[a1]
      if (!c || patches.some((p) => p.op === 'shiftCanvas' && p.sheet === self)) continue
      if (patches.some((p) => (p.op === 'setCanvasCells' && p.sheet === self && a1! in p.cells) || (p.op === 'setOverrides' && p.sheet === self && p.keys.includes(a1!)))) continue
      this.binds.add(at)
      // (under the names of after this commit, as all it writes: the same formula may say the old one too)
      const say = { ...c as Record<string, unknown> }
      if (this.named) for (const f of CELL_FIELDS) if (typeof say[f] === 'string') say[f] = new Codec(this.lines, this.named).retext(cx, say[f] as string, self).text
      patches.push(row ? { op: 'setOverrides', sheet: self, keys: [a1!], v: [clone(say)] } as Patch : { op: 'setCanvasCells', sheet: self, cells: { [a1!]: clone(say) } } as Patch)
    }
  }
  private binds = new Set<string>()
  /** 1 when a cell is written although its text stays: what the text means is another thing. */
  private meant(node: string, key: () => string): 0 | 1 {
    if (!this.binds.size && !this.prior?.size) return 0
    const k = key(), at = `${node} ${k}`
    return this.binds.has(at) || (this.prior?.has(at) && JSON.stringify(this.prior.get(at)) !== JSON.stringify(this.lost[node]?.[k])) ? 1 : 0
  }
  /** what this commit writes: `<node> <key>`, or a whole sheet's node */
  private wrote = new Set<string>()
  /** one patch of a commit, made in the copy that the next one is read against */
  private ahead(view: DashDoc, p: Patch): void {
    if (p.op === 'reorderSheets') { // (it names those that are shown)
      const by = new Map(view.sheets.map((s) => [s.id, s])), l = p.order.filter((id) => by.has(id))
      view.sheets = [...l.map((id) => by.get(id)!), ...view.sheets.filter((s) => !l.includes(s.id))]
      return
    }
    const q = structuredClone(p)
    applyPatch(view, q)
    // (what it cuts short is known before the next one cuts what is left of it)
    const s = this.localShifts[this.localShifts.length - 1]
    if (q.op === 'shiftCanvas' && s?.p === p) this.noteCuts(q, s.was)
    if (p.op === 'setSheet' && !p.sheet && this.attic[p.id]) view.sheets.push(light(this.attic[p.id]))
  }

  /** Cells an earlier patch of this commit wrote. The document does not hold that
   *  write yet, so a later one is not measured against it: it claims everything. */
  private claimed: Set<string> | null = null
  private claims(cell: string, mask: number): number {
    if (!this.claimed) return mask
    const again = this.claimed.has(cell)
    if (mask || again) this.claimed.add(cell)
    return again ? 3 : mask
  }

  /** the running sheet-id order during local() (see there); null otherwise */
  private batchSheets: string[] | null = null

  /** The name table as the patches of THIS `local` call have left it — the
   *  doc is pre-apply, so a second names patch in one commit must diff
   *  against the first one's result, not against the document. */
  private namesSeen: Record<string, unknown> | undefined
  /** the dashboards, likewise */
  private viewsSeen: DashDoc | undefined

  /** The sheets this commit's earlier patches have already commented on, as they
   *  left them; null outside a commit of several. */
  private cmBatch: Map<string, DashDoc> | null = null

  /**
   * The document as the NEXT comment patch of this commit will find it. Patches
   * are minted before any of them is applied, but the store applies them in
   * turn: minted against the untouched thread, the second of a reply and a
   * Resolve took the reply back.
   */
  private cmView(doc: DashDoc, sheetId: string): DashDoc {
    if (!this.cmBatch) return doc
    let v = this.cmBatch.get(sheetId)
    if (!v) {
      const s = doc.sheets.find((x) => x.id === sheetId) as (Sheet & { comments?: unknown }) | undefined
      if (!s) return doc
      v = { sheets: [{ ...s, comments: clone(s.comments) }] } as unknown as DashDoc
      this.cmBatch.set(sheetId, v)
    }
    return v
  }

  /** …and the one of them that is being written */
  private localOne(doc: DashDoc, p: Patch, ops: Op[]): void {
    this.mints.clear()
    const push = <T extends Op>(o: T): T => {
      // Never put this copy's own keys on the wire (LOCAL_ONLY_DOC_KEYS).
      if (o.op === 'set' && ((o as unknown as SetOp).n ?? DOC_NODE) === DOC_NODE && isLocalOnlyDocKey((o as unknown as SetOp).k)) return o
      ops.push(this.saysInto(doc, this.outward(o)) as T)
      return o
    }
    // A sheet brought in whole goes out as its author will hold it (keyComments).
    if (p.op === 'setSheet' && p.sheet) {
      keyComments(p.sheet)
      this.cmBatch?.set(p.id, { sheets: [clone(p.sheet)] } as unknown as DashDoc) // for a comment on it later in this commit
    }
    const kinds = p.op === 'setCells' || p.op === 'setColumn' ? this.asKind.get(`${p.sheet} ${p.col}`) : undefined
    if (kinds && (p.op === 'setCells' || p.op === 'setColumn')) {
      const read = kinds[0] === p ? this.readOnly_(doc, p.sheet, p.col, kinds) : null, was = tableOf(doc, p.sheet)?.columns.find((c) => c.id === p.col)
      if (read) this.mintRead(p.sheet, p.col, Object.fromEntries(Object.keys(Object.assign({}, ...kinds.map((q) => (q.op === 'setColumn' ? q.patch : {})))).filter((k) => !same((was as unknown as Record<string, unknown>)[k], (read.column as unknown as Record<string, unknown>)[k])).map((k) => [k, (read.column as unknown as Record<string, unknown>)[k]])), read.odd, push)
      if (p.op === 'setCells') { delete p.dictLen; delete p.dictWas }
      return
    }
    switch (p.op) {
      case 'setCells': {
        // dictLen is a local undo artefact (it truncates a dictionary this edit
        // grew); shipping it would truncate the RECEIVER's dictionary, which
        // has a different length. Values are the wire format, never indices.
        //
        // It also has to be DISARMED HERE, on the patch the store is about to
        // apply, and that is not tidiness — it is a silent data loss.
        //
        // A dictionary column's `idx` array points into a dictionary SHARED by
        // every cell in the column, and `applyPatch` honours `dictLen` with a
        // blunt `data.dict.length = p.dictLen`. That is sound for one writer:
        // the only entries above the watermark are the ones this patch interned,
        // and undo unwinds edits in the order they were made, so the dictionary
        // is always exactly the length the inverse expects. Under collaboration
        // it is false. A remote `cell` op that lands BETWEEN a local commit and
        // its undo interns its own strings into the same dictionary, above the
        // watermark the inverse recorded — so the undo drops them, and every
        // cell pointing at them reads back null. It is asymmetric by
        // construction: only the undoing replica truncates, only the values it
        // did not author are lost, and NOTHING in the sync state changes — no
        // register moves, no birth, no tomb — so the two replicas end up with
        // identical sync states and different workbooks. That is exactly the
        // shape of rig seeds 124 (ACTORS=4, STEPS=250) and 307 (ACTORS=5,
        // STEPS=300): a text column with two blanks where a peer's values were,
        // and every other field in agreement.
        //
        // The neighbouring guess — that the loss was in the column dead-window
        // path (resetColumnValues/parkColumn) — was wrong; the column in both
        // seeds was never deleted at all. The undo that loses the values need
        // not even name the affected rows.
        //
        // Disarming costs the orphaned strings (the dictionary no longer shrinks
        // back), which store.ts already calls "semantically right and no longer
        // byte-identical". A live session has given that up regardless: two
        // replicas intern in the order their ops arrive, so their dictionaries
        // never matched byte-for-byte — which is why the rig's fingerprint
        // compares materialized values, not encodings.
        delete p.dictLen
        delete p.dictWas
        // (an undo writes nothing new: each value is as old as it was before what is undone, and what somebody typed after that is newer. Done again it is new)
        const k = vKey(p.col), fresh: Reg = [this.lamport + 1, this.actor], nodes = p.rids.map((rid) => rowNode(p.sheet, rid)), has = nodes.map((n, i): Reg => this.ageHere(n, k, p.rids[i]))
        const was = !this.undoing ? null : nodes.map((n) => (this.again__(n, k) ? undefined : this.before_(n, k))), old = was?.some(Boolean) ? was.map((x) => x ?? fresh) : undefined
        // (in a lookup the step knows only that nothing was shown before it: taken back, what was beneath is beneath again)
        const covers = this.undoing && keepsNone(tableOf(doc, p.sheet)?.columns.find((c) => c.id === p.col)) ? p.rids.map((rid) => this.beneath_(p.sheet, rid, p.col)) : []
        const o = push<CellOp>({ ...this.stamp(), op: 'cell', sh: p.sheet, col: p.col, rids: p.rids.slice(), v: clone(p.v), ...(this.remade?.has(`${p.sheet} ${p.col}`) ? this.heardOf() : {}), ...(old ? { from: runsOf(old), back: runsOf(has.map((x): Reg => (x[1].split('!')[0] === this.actor ? [x[0], this.actor] : [0, '']))) } : sawOf(has, this.actor)) })
        covers.forEach((x, i) => { if (x) { const at = `${nodes[i]} ${k}`; this.unseen.set(at, [...(this.unseen.get(at) ?? []).slice(-UNDOS_KEPT), { x: clone(x), r: [o.l, o.a] }]) } })
        nodes.forEach((n) => this.setReg(n, k, [o.l, o.a]))
        const said = ops[ops.length - 1] as CellOp // (with what it says of its type and its records)
        this.takesBack(said)
        this.isMine(said, p.col)
        this.replaced(o, old ?? has, false, !!old)
        break
      }
      case 'setOverrides': {
        // Diffed against the PRE-state, for the reason `setCanvasCells` gives
        // two arms down: the patch carries WHOLE overrides (cellfmt.ts writes
        // `{...over, bold:true}`), so the object alone cannot say whether the
        // correction moved, the formatting moved, or neither.
        const sheet = tableOf(doc, p.sheet)
        const keys: string[] = []
        const vals: Array<CellOverride | null> = []
        const masks: number[] = []
        for (let i = 0; i < p.keys.length; i++) {
          const k = p.keys[i]
          const next = (p.v[i] ?? null) as CellOverride | null
          const m = this.claims(`${p.sheet} ${k}`, ovMask(sheet?.cells?.[k], next) | this.meant(rowNode(p.sheet, Number(k.slice(k.indexOf(':') + 1))), () => oKey(k.slice(0, k.indexOf(':')))))
          if (!m) continue // wrote what was already there: nothing to claim
          keys.push(k)
          vals.push(next)
          masks.push(m)
        }
        if (!keys.length) break
        // (an undo writes nothing new: what it puts back is as old as it was before what is undone, `was_`)
        const places = placesIn({ op: 'ovr', sh: p.sheet, keys } as unknown as Op), fresh = this.lamport + 1, old = places.map(([n, k]): Reg => { const x = this.reg(n, k); return this.undoing ? (x && this.was_.get(x.join(' '))?.gone ? this.took(x, n, k) : undefined) ?? [fresh, this.actor] : this.ageAt(n, k) })
        const o = push<OvrOp>({
          ...this.stamp(), op: 'ovr', sh: p.sheet, keys, v: clone(vals), m: masks, ...((this.undoing || p.along) && old.some((x) => x[0] < fresh) ? { from: runsOf(old) } : {}),
          ...(this.goes?.size && vals.every((v) => v === null) && keys.every((k) => { const i = k.indexOf(':') + 1; return this.goes!.has(`${p.sheet} ${k.slice(0, i)}`) || this.goes!.has(`${p.sheet} ${k.slice(i)}`) }) ? { with: 1 as const } : {}),
        })
        keys.forEach((k, i) => {
          const col = k.slice(0, k.indexOf(':'))
          const rid = Number(k.slice(k.indexOf(':') + 1))
          const node = rowNode(p.sheet, rid)
          if (masks[i] & 1) this.setReg(node, oKey(col), [o.l, o.a])
          this.wrote.add(`${node} ${oKey(col)}`)
          if (masks[i] & 2) this.setReg(node, oPKey(col), [o.l, o.a])
        })
        if (o.with || (this.undoing && o.from)) this.replaced(o, old, !!o.with)
        else if (o.from) { this.replaced(o, old); this.dated(o) } // (a reference that follows: what somebody types there meanwhile is newer)
        break
      }
      case 'setCanvasCells': {
        // Diffed against the PRE-state, which is the only place the claim can
        // be computed: the patch carries whole cells (cellprops.ts writes
        // `{...cell, bold:true}`), so the object alone cannot say whether the
        // value moved, the formatting moved, or neither.
        const sheet = canvasOf(doc, p.sheet)
        const n = shNode(p.sheet)
        const keys: string[] = []
        const vals: Array<CanvasCell | null> = []
        const masks: number[] = [], cx = this.cx()
        for (const [k, next] of Object.entries(p.cells)) {
          const m = this.claims(`${p.sheet} ${k}`, cvMask(sheet?.cells?.[k], next ?? null) | this.meant(n, () => cvKey(cx.key(p.sheet, k))))
          if (!m) continue // wrote what was already there: nothing to claim
          keys.push(k)
          vals.push(next ?? null)
          masks.push(m)
        }
        if (!keys.length) break
        keys.forEach((k, i) => { keys[i] = cx.key(p.sheet, k); this.wrote.add(`${n} ${cvKey(keys[i])}`) })
        const mv = p.moved ? this.saidOf(p.moved) : null, st = this.stamp(), at = p.along || p.soft ? keys.map((k) => just(this.auth(n, cvKey(k)), st.l, st.a)) : null
        const o = push<CvCellOp>({ ...st, op: 'cvc', sh: p.sheet, keys, v: clone(vals), m: masks, ...(at ? { at } : this.undoing ? {} : sawOf(keys.map((k) => this.reg(n, cvKey(k))), this.actor)), ...(mv && mv.length <= MOVES_MAX ? { mv, ...this.heardOf() } : {}) })
        if (o.mv) this.moved({ ...o, mv: o.mv.map((c) => cx.encCell(c, p.sheet)) })
        keys.forEach((k, i) => {
          if (masks[i] & 1) this.setReg(n, cvKey(k), at ? at[i] : [o.l, o.a])
          if (masks[i] & 2) this.setReg(n, cvPKey(k), [o.l, o.a])
        })
        break
      }
      case 'sortCells': {
        // Which record lies in which row: one value, and no cell is written.
        if (!canvasOf(doc, p.sheet)) break
        const had = this.lines.known(p.sheet).order, st = this.stamp(), x = this.lines
        const order = sorted(x.known(p.sheet), x.seats(p.sheet), x.of(p.sheet, 'row'), x.of(p.sheet, 'col'), p.c0, p.c1, p.from, p.rows, [st.l, st.a], this.listEnds(p.sheet))
        push<SrtOp>({ ...st, op: 'srt', sh: p.sheet, v: orderJSON(order)[2], ...(had ? { on: [had.at[0], had.at[1]] as Reg } : {}) })
        this.put(p.sheet, 'row', { order, l: st.l, a: st.a }, false)
        this.sortedHere(doc, p, x)
        break
      }
      case 'shiftCanvas': {
        // Rows and columns have identities (lines.ts), so this is one small op and no
        // cell is written: what somebody else types meanwhile stays with its row.
        const sheet = canvasOf(doc, p.sheet)
        if (!sheet) break
        const n = shNode(p.sheet), x = this.lines.of(p.sheet, p.axis), was = this.lines, back = p.count > 0 && !!p.ids, seats = was.seats(p.sheet)
        this.keepHidden(sheet, p.axis, p.count < 0 ? p.ids ?? x.runs(p.at, -p.count) : x.runs(MAX_LINES[p.axis] - p.count, p.count), x)
        if (p.count > 0) { // (a redo, after somebody has written in the last row)
          const end = MAX_LINES[p.axis] - p.count, off: Record<string, CanvasCell> = {}
          for (const k in sheet.cells) if (lineAt(k, p.axis) >= end) off[k] = sheet.cells[k]
          if (Object.keys(off).length) this.pushedOff(p.sheet, { restore: off } as unknown as CanvasShift, was)
        }
        if (p.count > 0 && !p.ids) {
          const st = this.stamp(), id = `${this.actor.replace(/[^\w-]/g, '') || 'x'}.${st.s}`
          const b = x.blockAt(p.at, p.count, id, st.l, blockActor(id))
          const off = b.beside ? x.offBy(b.beside.filter((r) => r[1]), this.actor) : []
          push<LinOp>({ ...st, op: 'lin', sh: p.sheet, ax: p.axis, id, n: b.n, after: b.after, ...(b.beside ? { beside: b.beside } : {}), ...(off.length ? { off } : {}) })
          p.ids = [[lineId(id, 0), p.count]]
          this.put(p.sheet, p.axis, { block: b }, false)
        } else {
          p.ids ??= x.runs(p.at, -p.count)
          const dead = p.count < 0 ? 1 : 0, st = this.stamp()
          // (the records that come back with these rows: if this is taken back in its turn, they go again, wherever they lie)
          if (!dead && p.axis === 'row' && was.known(p.sheet).order) p.recs = p.ids.flatMap(([id, k]) => { const [src, f] = splitId(id); return Array.from({ length: k }, (_, i) => lineId(src, f + i)) }).map((id): [LineId, Meant] => [id, was.meantWith(p.sheet, id)]).filter(([, l]) => l.length)
          if (dead) this.park(sheet, p.axis, p.ids)
          const recs = dead && p.axis === 'row' ? p.recs ?? seenIn(was, p.sheet, p.ids) : []
          if (recs.length) this.put(p.sheet, p.axis, meantStep(recs, st.l, st.a), false)
          for (const [id, k] of p.ids) { const [src, f] = splitId(id); this.put(p.sheet, p.axis, { src, from: f, to: f + k - 1, dead: !!dead, l: st.l, a: st.a }, false) }
          const more = this.offer(p, this.cx(was))
          const vals = dead ? [] : this.parkedIn(n, p.axis, p.ids)
          push<LstOp>({ ...st, op: 'lst', sh: p.sheet, ax: p.axis, ids: clone(p.ids), dead, ...(dead ? this.heardOf() : {}), ...(vals.length ? { vals } : {}), ...(recs.length ? { recs } : {}) })
          this.mintParked(p.sheet, more, ops)
        }
        // (the document is as it was until the store has made this: `settleLines`)
        if (!sameSeats(seats, this.lines.seats(p.sheet))) this.lines = this.lines.holding(p.sheet, seats)
        if (back) delete p.cuts // the state knows what was cut short, whoever has written there since
        // The step's own copy of the cells is not what comes back (rule 4). The store writes what is
        // parked here, with the lines, so the rest of the commit and everybody told of it finds it there.
        const b = this.placing(doc, p.sheet)
        b.sheet = { ...sheet, cells: {}, cols: {}, rows: {} } // (the document has not moved yet; there is nothing in a line that comes back)
        this.unpark(b)
        delete p.restore; delete p.restoreSizes; delete p.away
        for (const at of b.cells.keys()) this.wrote.add(`${n} ${cvKey(b.cx.key(p.sheet, at))}`)
        if (b.cells.size) p.restore = Object.fromEntries([...b.cells].filter((e): e is [string, CanvasCell] => !!e[1]))
        if (Object.keys(b.cols).length || Object.keys(b.rows).length) p.restoreSizes = { ...(Object.keys(b.cols).length ? { cols: b.cols as Record<string, number> } : {}), ...(Object.keys(b.rows).length ? { rows: b.rows as Record<string, number> } : {}) }
        this.localShifts.push({ p, was, hid: Object.keys(this.attic) })
        break
      }
      case 'hideLines': {
        const x = this.lines.of(p.sheet, p.axis)
        for (const [name, list] of [['hide', p.hide], ['show', p.show]] as const) {
          const runs = (list ?? []).flatMap(([a, b]) => x.runs(a, b - a + 1))
          for (let i = 0; i < runs.length; i += 5000) {
            const o = push<HidOp>({ ...this.stamp(), op: 'hid', sh: p.sheet, ax: p.axis, [name]: runs.slice(i, i + HID_RUNS) })
            this.word(o)
          }
        }
        break
      }
      case 'setCanvasSizes': {
        const n = shNode(p.sheet)
        const keys: string[] = []
        const vals: Array<number | null> = []
        const cx = this.cx()
        for (const [k, v] of Object.entries(p.cols ?? {})) { keys.push(cx.sizeKey(p.sheet, `w${k}`)); vals.push(v ?? null) }
        for (const [k, v] of Object.entries(p.rows ?? {})) { keys.push(cx.sizeKey(p.sheet, `h${k}`)); vals.push(v ?? null) }
        if (!keys.length) break
        const o = push<CvSizeOp>({ ...this.stamp(), op: 'cvz', sh: p.sheet, keys, v: vals.slice() })
        keys.forEach((k) => this.setReg(n, cvZKey(k[0] as 'w' | 'h', k.slice(1)), [o.l, o.a]))
        break
      }
      case 'insertRows': {
        const before = this.rids[p.sheet] ?? []
        // Simulate the store's own splice (store.ts insertRows: ascending by
        // position, each `at` a position in the GROWING list) so the keys are
        // minted between the right neighbours — including rows inserted
        // earlier in this same patch, which is why the keys are assigned in
        // the same ascending pass rather than up front.
        const flat = rleExpand(before)
        const order = p.rids.map((rid, i) => ({ rid, at: p.at?.[i] ?? flat.length + i, i }))
          .sort((a, b) => a.at - b.at)
        const ord: string[] = new Array(p.rids.length).fill('')
        // (one that is put back has the place it had, whatever stands beside it now)
        const hadKey = (rid: number): string => { const node = rowNode(p.sheet, rid); return this.rpos[node] !== undefined || ((this.births[node] || this.tombs[node]) && rleHas(this.base[p.sheet] ?? [], rid)) ? this.rowKey(p.sheet, rid) : '' }
        // Rows put in one below the other share out the gap: each between the one before it and the next old row
        // had a longer key than that one, and twenty thousand of them made an edit of eighty megabytes.
        const shared = new Map<number, string>()
        for (const [n, { rid, at, i }] of order.entries()) {
          const pos = Math.min(at, flat.length)
          const lo = pos > 0 ? this.rowKey(p.sheet, flat[pos - 1]) : ''
          const hi = pos < flat.length ? this.rowKey(p.sheet, flat[pos]) : ''
          // The actor suffix is not decoration. Two replicas inserting between
          // the same neighbours compute the SAME midstring, and then the list
          // each one materialises depends on which rows it happened to have —
          // one replica's sequence stops being sorted by key and every later
          // binary search lands somewhere else (rig seed 42). Suffixing makes
          // every key unique, so the sequence is sorted by construction on
          // every replica. Safe to append: keyBetween never returns a key that
          // is a prefix of its upper bound, so extending it cannot overshoot.
          const had = hadKey(rid)
          if (!had && !shared.has(rid)) {
            let m = n
            while (m + 1 < order.length && order[m + 1].at === order[m].at + 1 && !hadKey(order[m + 1].rid)) m++
            const run = m - n + 1
            // …and so do two of one replica, when the first was deleted in between: that one may be put back. Hence the row in the key of
            // a single one (V, so that no key is another with a 0 behind it), and a gap that no row has used for many.
            if (run > 8) { const used = new Set(Object.values(this.rpos)), of = (g: string, x: number): string => g + evenKey(x - n, run) + this.keySuffix; let gap = keyBetween(lo, hi); while (order.slice(n, m + 1).some((_, x) => used.has(of(gap, n + x)))) gap = keyBetween(of(gap, m), hi); for (let x = n; x <= m; x++) shared.set(order[x].rid, of(gap, x)) }
          }
          const key = shared.get(rid) ?? (had > lo && (!hi || had < hi) ? had : `${keyBetween(lo, hi)}${this.keySuffix}${rid.toString(36)}V`)
          ord[i] = key
          this.rpos[rowNode(p.sheet, rid)] = key
          flat.splice(pos, 0, rid)
        }
        // ROWS THAT ARE PUT BACK say nothing new of what is in them: it goes out as cells, each as old as it is, as for a column (`mintColumn`).
        // With the insert it was as new as that, nobody knew how old it had been, and what somebody had taken back or typed over meanwhile was not known for it.
        const back = !!this.undoing && !!p.values, vals = back ? undefined : p.values
        const o = push<RinsOp>({
          ...this.stamp(), op: 'rins', sh: p.sheet, rids: p.rids.slice(), ord,
          ...(vals ? { vals: clone(vals) } : {}), ...(p.rids.some((x) => this.tombs[rowNode(p.sheet, x)]) ? this.heardOf() : {}),
        })
        if (!this.undoing) for (const c of Object.keys(p.values ?? {})) this.isMine(ops[ops.length - 1] as RinsOp, c)
        if (p.values && Object.keys(p.values).length) this.putIn.push({ sh: p.sheet, rids: p.rids.slice(), s: o.s })
        p.rids.forEach((rid, at) => {
          const n = rowNode(p.sheet, rid)
          dbg(n, `local rins@${o.l} vals=${Object.keys(p.values ?? {})}`)
          this.bornAgain(n, [o.l, o.a], Object.keys(vals ?? {}))
          this.putBack(n, o)
          if (p.rids.length <= 5000) this.gives_(n, [o.l, o.a])
          // NOT `delete this.stash[n]`: values parked for columns this insert
          // does not carry still belong to the row, and settle() is what puts
          // them back. Dropping them here left the author of an undo showing a
          // blank cell that every collaborator could see filled in.
          const its: Record<string, unknown> = {}
          for (const [col, arr] of Object.entries(vals ?? {})) its[col] = arr[at]
          this.localRows.push({ sh: p.sheet, rid, birth: [o.l, o.a], named: this.rnamed[n] ?? [], vals: its })
        })
        if (back) for (const [col, arr] of Object.entries(p.values!)) {
          const on = p.rids.flatMap((_, i) => (arr[i] === null || arr[i] === undefined ? [] : [i])), k = vKey(col), nodes = on.map((i) => rowNode(p.sheet, p.rids[i]))
          if (!on.length) continue
          const was = nodes.map((n): Reg => { const x = this.ageAt(n, k); return this.notHere(n, k, x) ? [0, ''] : x })
          this.bringing = true // (nobody has typed it: `remember`)
          const c = push<CellOp>({ ...this.stamp(), op: 'cell', sh: p.sheet, col, rids: on.map((i) => p.rids[i]), v: on.map((i) => clone(arr[i])), from: runsOf(was) }), said: Reg = [c.l, c.a]
          this.bringing = false
          for (const n of nodes) this.setReg(n, k, said)
          this.replaced(c, was)
          this.dated(c)
          this.localBack.push({ sh: p.sheet, col, rids: c.rids, vals: clone(c.v), said })
          // (somebody may be putting the column back at this moment, and not know of these rows: `layBack`)
          if (c.rids.length <= 1000) c.rids.forEach((rid, i) => { if (was[i][1] === '' && was[i][0] <= 0) this.given_(p.sheet, rid, col, this.inOp(c, col, i, said)) })
        }
        this.rids[p.sheet] = rleCompress(flat)
        this.mintOverrides(p.sheet, p.overrides, push)
        if (this.undoing) this.layThere(doc, p.sheet, p.rids, null)
        break
      }
      case 'deleteRows': {
        const before = this.rids[p.sheet] ?? []
        const sheet = tableOf(doc, p.sheet)
        const o = push<RdelOp>({ ...this.stamp(), op: 'rdel', sh: p.sheet, rids: p.rids.slice(), ...this.heardOf() })
        p.rids.forEach((rid) => {
          const n = rowNode(p.sheet, rid)
          dbg(n, `local rdel@${o.l}`)
          if (sheet) this.stashRow(sheet, p.sheet, rid)
          this.tombs[n] = [o.l, o.a]; this.buriedNow = true
        })
        const flat = rleExpand(before).filter((r) => !p.rids.includes(r))
        this.rids[p.sheet] = rleCompress(flat)
        break
      }
      case 'addColumn': {
        const sheet = tableOf(doc, p.sheet)
        const ids = sheet ? sheet.columns.map((c) => c.id) : []
        const at = p.at ?? ids.length
        ids.splice(at, 0, p.column.id)
        const had = this.pos[colNode(p.sheet, p.column.id)]?.o, key = (i: number): string | undefined => (ids[i] === undefined ? undefined : this.pos[colNode(p.sheet, ids[i])]?.o)
        const ord = had !== undefined && had > (key(at - 1) ?? '') && had < (key(at + 1) ?? '\uffff') ? had : this.keyAround(shNode(p.sheet), ids.map((id) => colNode(p.sheet, id)), at)
        this.mintColumn(p.sheet, p.column, p.data, ord, push)
        this.mintOverrides(p.sheet, p.overrides, push)
        if (p.away) this.mintAway(p.sheet, p.column.id, p.away, push)
        if (this.undoing) this.layThere(doc, p.sheet, null, p.column.id)
        break
      }
      case 'removeColumn': {
        const n = colNode(p.sheet, p.col)
        const sheet = tableOf(doc, p.sheet)
        const col = sheet?.columns.find((c) => c.id === p.col)
        const o = push<DelOp>({ ...this.stamp(), op: 'del', n, ...this.heardOf() })
        if (sheet) this.parkColumn(sheet, p.col)
        if (col) this.stashNode(col as unknown as Record<string, unknown>, n)
        this.tombs[n] = [o.l, o.a]; this.buriedNow = true
        break
      }
      case 'reorderColumns': {
        this.diffOrder(p.order.map((id) => colNode(p.sheet, id)), shNode(p.sheet), push)
        break
      }
      case 'setColumn': {
        const read = p.patch.type === undefined && !p.data ? null : this.readOnly_(doc, p.sheet, p.col, [p])
        this.mintRead(p.sheet, p.col, p.patch as Partial<Column>, read?.odd ?? [], push, !!p.data && !p.reads && !this.undoing)
        break
      }
      case 'setSheetProps': {
        const n = shNode(p.sheet)
        const view = this.cmView(doc, p.sheet)
        this.mintCommentList(view, p, push)
        if (view !== doc && ('comments' in p.props || p.drop?.includes('comments'))) {
          (view.sheets[0] as { comments?: unknown }).comments = clone(p.props.comments)
        }
        for (const [k, v] of Object.entries(p.props)) {
          if (k === 'comments') continue // minted above, thread by thread
          this.wrote.add(`${n} ${k}`)
          const o = push<SetOp>({ ...this.stamp(), op: 'set', n, k, v: clone(v) })
          this.setReg(n, k, [o.l, o.a])
        }
        for (const k of p.drop ?? []) {
          if (k === 'comments') continue
          const o = push<SetOp>({ ...this.stamp(), op: 'set', n, k })
          this.setReg(n, k, [o.l, o.a])
        }
        break
      }
      case 'setMeasure': {
        const k = `measures.${p.name}`
        const o = push<SetOp>({ ...this.stamp(), op: 'set', k, ...(p.measure === undefined ? {} : { v: clone(p.measure) }) })
        this.setReg(DOC_NODE, k, [o.l, o.a])
        break
      }
      case 'setDocProps': {
        // DEFINED NAMES travel PER ENTRY (`names.<key>`), like measures: two
        // people defining two different names at once must both keep theirs,
        // which a whole-table write would not give them. Every other key
        // still ships as a snapshot, exactly as before.
        const rest = Object.keys(p.props).filter((k) => k !== 'names')
        const dropsNames = (p.drop ?? []).includes('names')
        if ('names' in p.props || dropsNames) {
          const before = this.namesSeen ?? ((doc.names ?? {}) as Record<string, unknown>)
          const after = (dropsNames ? {} : (p.props.names ?? {})) as Record<string, unknown>
          for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
            const v = Object.hasOwn(after, name) ? after[name] : undefined
            if (v !== undefined && JSON.stringify(v) === JSON.stringify(before[name])) continue
            const k = `names.${name}`
            const o = push<SetOp>({ ...this.stamp(), op: 'set', k, ...(v === undefined ? {} : { v: clone(v) }) })
            this.setReg(DOC_NODE, k, [o.l, o.a])
            this.wrote.add(`${DOC_NODE} ${k}`)
            this.wrote.add(`${DOC_NODE} ${k}`)
          }
          this.namesSeen = after
        }
        // Everything else at the top of the document (the chart, a story) is one
        // value: the last writer wins. It went as a snapshot, and a snapshot
        // only merges what has a register, so it reached nobody.
        for (const k of rest) {
          const o = push<SetOp>({ ...this.stamp(), op: 'set', k, v: clone(p.props[k]) })
          this.setReg(DOC_NODE, k, [o.l, o.a])
        }
        for (const k of p.drop ?? []) {
          if (k === 'names') continue
          const o = push<SetOp>({ ...this.stamp(), op: 'set', k })
          this.setReg(DOC_NODE, k, [o.l, o.a])
        }
        break
      }
      case 'setView': {
        // Dashboards: the whole list is one value, for the same reason.
        this.viewsSeen ??= { sheets: [], views: clone((doc as { views?: unknown }).views) } as unknown as DashDoc
        applyPatch(this.viewsSeen, clone(p))
        const v = (this.viewsSeen as { views?: unknown }).views
        const o = push<SetOp>({ ...this.stamp(), op: 'set', k: 'views', ...(v === undefined ? {} : { v: clone(v) }) })
        this.setReg(DOC_NODE, 'views', [o.l, o.a])
        break
      }
      case 'setTitle': {
        const o = push<SetOp>({ ...this.stamp(), op: 'set', k: 'title', v: p.title })
        this.setReg(DOC_NODE, 'title', [o.l, o.a])
        break
      }
      // SHEET STRUCTURE. Adding, removing and moving a tab used to fall to the
      // default arm, and a snapshot cannot carry what these need: a new sheet
      // arrived with no order key (so it sorted FIRST on every peer), a removed
      // one left no tombstone (so the peer kept it and handed it back on the
      // next exchange), and a reorder moved no `pos` register (so the author's
      // own tabs snapped back at the next structural apply). The ops below are
      // the `ins`/`del`/`ord` on `s␟<id>` that every SYNC_V 2 peer already
      // applies — no new wire shape, no version bump. scripts/test-dash-sheetsync.ts.
      case 'setSheet': {
        const order = this.batchSheets ?? doc.sheets.map((s) => s.id)
        const at = order.indexOf(p.id)
        if (at >= 0) { // (an undo gives it back)
          const n = shNode(p.id), rows = rowNode(p.id, 0).slice(0, -1)
          this.wholes.add(n)
          for (const [node, keys] of Object.entries(this.lost)) if (node === n || node.startsWith(rows)) for (const [k, v] of Object.entries(keys)) if (!this.priors.has(`${node} ${k}`)) this.priors.set(`${node} ${k}`, v)
        }
        if (p.sheet === undefined) {
          if (at < 0) break // removing what is not there: applyPatch is a no-op too
          // It is put away whole, and undoing this shows it again (§6.9b, rule 6).
          push(this.sheetDel(p.id))
          order.splice(at, 1)
          break
        }
        const { away, und, cut, mine } = p as { away?: Gone; und?: boolean; cut?: Record<string, unknown>; mine?: string[] }
        delete (p as { mine?: unknown }).mine
        delete (p as { away?: Gone }).away
        delete (p as { cut?: unknown }).cut
        delete (p as { und?: boolean }).und
        if (und && at < 0 && this.attic[p.id]) {
          const node = shNode(p.id), o = push<UndOp>({ ...this.stamp(), op: 'und', n: node }), key = (n: string): string => `${this.pos[n]?.o ?? ''} ${n}`
          this.backs[node] = [o.l, o.a]
          p.sheet = this.doc.sheets.find((s) => s.id === p.id) ?? this.attic[p.id]
          delete this.attic[p.id]
          const i = order.findIndex((id) => key(shNode(id)) > key(node)), by = i < 0 ? order.length : i
          // (where it was among the tabs: they may have been moved while it was away; `untie` says so)
          p.at = typeof p.at === 'number' && p.at >= 0 && p.at <= order.length ? p.at : by
          order.splice(p.at, 0, p.id)
          const had = p.sheet.name, others = order.filter((id) => id !== p.id).flatMap((id) => doc.sheets.filter((s) => s.id === id)), gone = this.tombs[node]
          // Another sheet was given its name since: that one keeps it. (One that had it all along, too: `apart`.)
          if (!others.some((s) => this.called(s).toLowerCase() === had.toLowerCase() && gone && regNewer(this.auth(shNode(s.id), 'name'), gone))) break
          const names = new Set(others.flatMap((s) => [s.name.toLowerCase(), this.called(s).toLowerCase()]))
          let k = 2
          while (names.has(`${had} (${k})`.toLowerCase())) k++
          p.sheet.name = `${had} (${k})`
          const r = push<SetOp>({ ...this.stamp(), op: 'set', n: node, k: 'name', v: p.sheet.name })
          this.setReg(node, 'name', [r.l, r.a])
          break
        }
        const put = (pos?: number): void => {
          const o = this.sheetIns(doc, p.sheet!, pos)
          if (this.gives.has(p.id)) this.again.set(`${p.id} ${o.l} ${o.a}`, this.gives.get(p.id)!)
          const n = shNode(p.id), had = this.lost[n]
          if (cut) this.lost[n] = clone(cut) // (what that version pointed at, and its text does not say)
          // (a merge or a protected area that this version has not is not in it: it was of the one before)
          else for (const k of Object.keys(had ?? {})) if (!isCvKey(k) && !(k in p.sheet!)) delete had[k]
          for (const [k, v] of Object.entries(away ?? {})) this.keep(n, k, v, [o.l, o.a])
          for (const k of mine ?? []) if (this.stash[n]?.[k]) this.own.set(`${n} ${k}`, this.stash[n][k])
          push(o)
          if (!away || p.sheet!.kind !== 'canvas') return
          const b = this.placing(doc, p.id), s = b.sheet = p.sheet = { ...p.sheet! } as CanvasSheet
          this.unpark(b) // (of a line that somebody has brought back since)
          s.cells = { ...s.cells, ...Object.fromEntries([...b.cells].filter((e): e is [string, CanvasCell] => !!e[1])) }
          for (const f of ['cols', 'rows'] as const) if (Object.keys(b[f]).length) s[f] = { ...s[f], ...b[f] as Record<string, number> }
        }
        const old = at >= 0 ? doc.sheets.find((s) => s.id === p.id) : undefined
        if (old && p.sheet.id === p.id) {
          // REPLACING a sheet in place, whatever kind it is and becomes: an insert over a live
          // copy is a delete-then-insert (applyIns), content included. As a
          // snapshot it reached nobody: a snapshot merges only registers.
          put()
          break
        }
        if (at >= 0 || p.sheet.id !== p.id) { this.unsynced = true; break } // (under another id than its own: nothing does)
        // the store splices at `at` when it is in range, else appends — mint
        // the key between the neighbours the sheet will actually land between
        const n = order.length
        const pos = typeof p.at === 'number' && p.at >= 0 && p.at <= n ? p.at : n
        put(pos)
        order.splice(pos, 0, p.id)
        break
      }
      case 'reorderSheets': {
        this.diffOrder(p.order.map((id) => shNode(id)), DOC_NODE, push)
        // the store applies only a true permutation of the current list
        const cur = this.batchSheets
        if (cur && p.order.length === cur.length && new Set(p.order).size === cur.length && p.order.every((id) => cur.includes(id))) {
          cur.splice(0, cur.length, ...p.order)
        }
        break
      }
      case 'setComment': {
        const view = this.cmView(doc, p.sheet)
        this.mintThread(view, p, push)
        if (view !== doc) applyPatch(view, clone(p))
        break
      }
      default:
        // applySteps / refreshBinding (the store refuses both today), or a
        // patch op a future build minted. Never silently dropped: the session
        // ships a whole-state snapshot. That is correct for an edit the
        // engine's REGISTERS can describe, and NOT for one that moves cells:
        // the snapshot is engine state, and the engine never saw the move
        // (measured — see case 'shiftCanvas'). Anything that moves a position
        // must be expressed as ops above, not left to this arm.
        this.unsynced = true
        break
    }
  }

  /** A column insert and its values. Also a column whose stored values a change of
   *  type rewrote: the new type alone left everybody else's as they were. */
  private heardOf(): { hv: Record<string, number> } { const l = Object.entries(this.vv).filter(([a]) => a !== this.actor); return { hv: Object.fromEntries(l) } }
  private mintColumn(sh: string, column: Column, data: ColumnData | undefined, ord: string, push: <T extends Op>(o: T) => T): void {
    const n = colNode(sh, column.id)
    this.wrote.add(`${n} formula`)
    this.mints.set(n, column)
    const o = push<InsOp>({
      ...this.stamp(), op: 'ins', n, ord, node: clone(column), ...(this.tombs[n] || tableOf(this.doc, sh)?.columns.some((c) => c.id === column.id) ? this.heardOf() : {}),
      // `pack` is an author-chosen archive encoding that cannot be written
      // into (store.ts refuses); a synced column comes back writable.
      ...(data ? { enc: data.enc === 'dict' ? 'dict' as const : 'raw' as const } : {}),
    })
    // The values follow as a cell op — see InsOp. Nulls are skipped: a
    // blank needs no register, and a fresh column is blank everywhere.
    const keep: number[] = []
    const vals: unknown[] = []
    let said: Reg | undefined
    if (data) {
      const rids = rleExpand(this.rids[sh] ?? [])
      rids.forEach((rid, i) => {
        const v = readCell(data, i)
        // (…but where somebody wrote and it is empty since, an undo says that: a colleague's copy knows what stood there before, and would show it again)
        if ((v === null || v === undefined) && !(this.undoing && this.reg(rowNode(sh, rid), vKey(column.id)))) return
        keep.push(rid)
        vals.push(v ?? null)
      })
      if (keep.length) {
        // (an undo writes nothing new: each value is as old as it was)
        const was = keep.map((x) => (this.undoing && tableOf(this.doc, sh)?.data[column.id] ? this.beforeIt(rowNode(sh, x), vKey(column.id)) : this.ageAt(rowNode(sh, x), vKey(column.id)))).map((r, i): Reg => (this.undoing && this.notHere(rowNode(sh, keep[i]), vKey(column.id), r) ? [0, ''] : r)), stamp = this.stamp() // (what somebody has written there and this copy lacks is asked for: the value here is the one before)
        this.bringing = !!this.undoing
        const c = push<CellOp>({ ...stamp, op: 'cell', sh: sh, col: column.id, rids: keep, v: clone(vals), from: runsOf(was.map((x): Reg => (this.undoing ? x : [stamp.l, stamp.a]))) })
        this.bringing = false
        said = [c.l, c.a]
        keep.forEach((rid) => this.setReg(rowNode(sh, rid), vKey(column.id), [c.l, c.a]))
        this.replaced(c, was)
      }
    }
    // (what somebody has written about it before it was deleted is as old as it was, and not as this insert)
    if (this.undoing) for (const k of Object.keys(this.regs[n] ?? {})) if (k !== 'formula' && (!this.stash[n]?.[k] || same(this.stash[n][k].v ?? null, (column as unknown as Record<string, unknown>)[k] ?? null))) {
      const v = (column as unknown as Record<string, unknown>)[k], at = this.ageAt(n, k), x = push<SetOp>({ ...this.stamp(), op: 'set', n, k, ...(v === undefined ? {} : { v: clone(v) }), from: [[1, at[0], at[1]]] })
      this.setReg(n, k, [x.l, x.a])
      this.dated(x)
    }
    this.births[n] = [o.l, o.a]
    this.putBack(n, o)
    this.gives_(n, [o.l, o.a])
    this.pos[n] = { p: shNode(sh), o: ord, r: [o.l, o.a] }
    delete this.stash[n]
    this.localCols.push({
      sh: sh, col: column.id, birth: [o.l, o.a],
      ...(data ? { enc: data.enc === 'dict' ? 'dict' as const : 'raw' as const } : {}),
      rids: keep, vals: clone(vals), said,
    })
  }

  /** what a column that is back held in rows that are deleted: known to all, for when such a row is back */
  private mintAway(sh: string, col: string, away: { rids: number[]; v: unknown[]; cells: Record<string, CellOverride> }, push: <T extends Op>(o: T) => T): void {
    const keep = (rid: number, k: string, v: unknown, r: Reg): void => { const n = rowNode(sh, rid); this.setReg(n, k, r); (this.stash[n] ??= {})[k] = { v: clone(v), r: clone(r) } }
    if (away.rids.length) { const o = push<CellOp>({ ...this.stamp(), op: 'cell', sh, col, rids: away.rids, v: clone(away.v) }); away.rids.forEach((rid, i) => { this.setReg(rowNode(sh, rid), vKey(col), [o.l, o.a]); this.parkVal(rowNode(sh, rid), col, this.mine_(rowNode(sh, rid), vKey(col), away.v[i], [o.l, o.a])) }) }
    this.mintOverrides(sh, away.cells, push)
    for (const [k, c] of Object.entries(away.cells)) { const rid = Number(k.slice(k.indexOf(':') + 1)), n = rowNode(sh, rid); for (const key of [oKey(col), oPKey(col)]) keep(rid, key, this.kept(n, key, c), this.reg(n, key)!) }
  }
  /** the corrections and formats that come back with a deleted row or column */
  private mintOverrides(sh: string, overrides: Record<string, CellOverride> | undefined, push: <T extends Op>(o: T) => T): void {
    const keys = Object.keys(overrides ?? {})
    if (!keys.length) return
    const places = placesIn({ op: 'ovr', sh, keys } as unknown as Op), was = places.map(([n, k]) => (this.undoing ? this.beforeIt(n, k) : this.ageAt(n, k)))
    const o = push<OvrOp>({ ...this.stamp(), op: 'ovr', sh, keys, v: keys.map((k) => clone(overrides![k])), m: keys.map(() => 3), from: runsOf(was) })
    for (const k of keys) {
      const col = k.slice(0, k.indexOf(':')), node = rowNode(sh, Number(k.slice(k.indexOf(':') + 1)))
      this.setReg(node, oKey(col), [o.l, o.a])
      this.setReg(node, oPKey(col), [o.l, o.a])
    }
    this.replaced(o, was)
  }

  /**
   * The column as `setColumn` is about to leave it, when that rewrites its stored
   * values (a change of type converts them, store.ts); null when it does not.
   * Throws when the store will: a value cannot be read as the new type.
   */
  /**
   * A TYPE SAYS HOW A COLUMN IS READ, and writes nothing. Every window reads what was typed by the type that the column has, so the type goes out as that word alone,
   * and with it only the cells that nobody else would read as they are here (a day in the order of this person's language, a word in a guessed column). It went out as
   * all values of the column, newer than whatever a colleague had typed in it meanwhile, and that was gone. Null: the column has to go out whole.
   */
  private readOnly_(doc: DashDoc, sh: string, c: string, l: ReadonlyArray<Extract<Patch, { op: 'setColumn' | 'setCells' }>>): { column: Column; odd: Array<[number, unknown]> } | null {
    const sheet = tableOf(doc, sh), was = sheet?.data[c], from = sheet?.columns.find((x) => x.id === c)
    if (!sheet || !was || was.enc === 'pack' || !from) return null
    const scratch = { sheets: [{ ...sheet, columns: [clone(from)], data: { [c]: clone(was) } }] } as unknown as DashDoc
    for (const p of l) applyPatch(scratch, structuredClone(p)) // (a field that goes is one that is undefined)
    const t = scratch.sheets[0] as TableSheet, data = t.data[c], column = t.columns[0], odd: Array<[number, unknown]> = [], notes: Array<[string, Val]> = []
    if (data.enc === 'pack') return null
    const cells = new Set(l.flatMap((p) => (p.op === 'setCells' ? p.rids : []))), whole = l.some((p) => p.op === 'setColumn' && p.data), named = (rid: number): boolean => whole || cells.has(rid)
    const left = keepsNone(from) && !keepsNone(column), shows = left && this.tookBack.has(colNode(sh, c)); let emptied = false
    rleExpand(sheet.rids).forEach((rid, i) => {
      const n = rowNode(sh, rid), now = readCell(data, i) ?? null, then = readCell(was, i) ?? null
      // (a lookup shows nothing of what was in the column. Whoever makes another kind of it, and does not take it back, has an empty column before them, and that is what it is)
      if (shows && (now === null || !this.undoing)) return // (…but it was theirs, and they have taken it back: `tookBack`)
      if (left && now === null) { const x = this.standing(sheet, c, i, rid); if (x.v !== null && x.v !== undefined) { emptied = true; this.cleared.set(`${n} ${vKey(c)}`, { x: clone(x) }); odd.push([rid, null]); return } }
      if (then === null && now === null) return
      const x = this.standing(sheet, c, i, rid)
      // (what stood there is not said again for it: nobody sees it)
      if (keepsNone(column) && (now === null || same(now, then) || same(now, x.v))) { if (isKept(x, null)) notes.push([n, x]); return }
      // (records that become text are written as they are called now: they may be deleted, or called something else, later)
      // (a row that came after this window had made something else of the column, and an undo makes choices or links of it again: the undo says nothing of that row, whose
      // text would stay here alone. Everybody reads it by the column, and so does this window, `readAgain`)
      if (this.undoing && !named(rid) && now !== null && isList(column) !== Array.isArray(now) && !(Array.isArray(now) && recordsIn(now).length) && !same(this.readsAs(x, column) ?? null, now)) notes.push([n, x])
      else if (!same(this.readsAs(x, column) ?? null, now) || (column.kind !== 'link' && Array.isArray(x.v) && recordsIn(x.v).length)) odd.push([rid, now])
      else if (isKept(x, now)) notes.push([n, x])
    })
    const at = colNode(sh, c)
    if (emptied) this.tookBack.delete(at)
    else if (left && (shows || this.undoing)) this.tookBack.set(at, shows)
    else if (keepsNone(column)) { if (this.undoing && this.tookBack.get(at)) this.tookBack.set(at, false); else this.tookBack.delete(at) }
    for (const [n, x] of notes) if (!this.typedOf(n, vKey(c), x.r)) (this.asTyped[n] ??= {})[vKey(c)] = clone(x)
    return { column, odd }
  }
  /** …and it is sent: what the column is now, and those cells, each as old as what it was made from (what somebody typed there meanwhile is newer, and goes back in) */
  private mintRead(sh: string, c: string, patch: Partial<Column>, odd: ReadonlyArray<readonly [number, unknown]>, push: <T extends Op>(o: T) => T, anew = false): void {
    const n = colNode(sh, c)
    this.ends.set(n, { ...this.ends.get(n), ...patch })
    for (const [k, v] of Object.entries(patch)) {
      this.wrote.add(`${n} ${k}`)
      const o = push<SetOp>({ ...this.stamp(), op: 'set', n, k, ...(v === undefined ? {} : { v: clone(v) }), ...(k === 'name' && !this.undoing ? sawOf([this.reg(n, k)], this.actor) : {}), ...(k === 'kind' && !this.undoing && keepsNone({ kind: v as Column['kind'] }) ? { saw: [[1, this.reg(n, k)?.[0] ?? 0, byOf(this.reg(n, k) ?? [0, ''])]] } : {}) }) // (a lookup by choice, and not by an undo: `tookBack`)
      this.setReg(n, k, [o.l, o.a])
    }
    if (!odd.length) return
    if (anew) { // (the column was given other values with its type: that is an edit of them)
      const o = push<CellOp>({ ...this.stamp(), op: 'cell', sh, col: c, rids: odd.map(([rid]) => rid), v: odd.map(([, v]) => clone(v)), ...this.heardOf() })
      for (const [rid] of odd) this.setReg(rowNode(sh, rid), vKey(c), [o.l, o.a])
      return
    }
    // (as old as the insert of its row, its column or its dataset, where nobody has written in it since)
    const older_ = [this.births[n], this.births[shNode(sh)]]
    const of = odd.map(([rid]): Reg => older_.reduce<Reg>((r, b) => (b && regNewer(b, r) ? b : r), this.cellAuth(sh, rid, vKey(c), this.rowNames(rowNode(sh, rid), c)) ?? [0, ''])), ages = odd.map(([rid], i): Reg | undefined => { const w = rowNode(sh, rid), e = this.knew.get(w); return this.ageOf(w, vKey(c)) ?? (e && cmpReg(e.r, of[i]) === 0 ? ((x: Reg): Reg => (byOf(x) === this.actor ? x : [0, '']))(this.ageHere(w, vKey(c), rid)) : undefined) }) // (of another's the stamp may have come since, without the value: they look after it themselves)
    const o: CellOp = { ...this.stamp(), op: 'cell', sh, col: c, rids: odd.map(([rid]) => rid), v: odd.map(([, v]) => clone(v)), on: runsOf(of), ...(ages.some(Boolean) ? { from: runsOf(ages.map((x, i) => x ?? of[i])) } : {}) }, at = stampsOf(o)
    odd.forEach(([rid, v], i) => { const k = `${rowNode(sh, rid)} ${vKey(c)}`, was = this.cleared.get(k); this.setReg(rowNode(sh, rid), vKey(c), at[i]); if (was && !was.r) { if (v === null) was.r = at[i]; else this.cleared.delete(k) } })
    push<CellOp>(o)
    this.dated(o)
  }
  /** By column, the patches of the step at hand that make links or choices of it, or neither again: all of it is said at the first of them */
  private kindly(doc: DashDoc, sh: string, c: string, l: readonly Patch[]): boolean {
    const t = tableOf(doc, sh), d = t?.data[c]
    return !!d && d.enc !== 'pack' && l.some((p) => p.op === 'setColumn' && 'kind' in p.patch )
  }
  private asKind = new Map<string, Array<Extract<Patch, { op: 'setColumn' | 'setCells' }>>>()
  /** One `setComment` as per-PART registers on a virtual thread node — see
   *  commentsync.ts. */
  private mintThread(doc: DashDoc, p: Extract<Patch, { op: 'setComment' }>, push: <T extends Op>(o: T) => T): void {
    const sets = mintComment(doc, p, this)
    if (!sets) { this.unsynced = true; return }
    const n = cmNode(p.sheet, p.id)
    if (p.comment === undefined && sets.length) {
      const sheet = doc.sheets.find((s) => s.id === p.sheet) as { comments?: Array<{ id?: unknown }> } | undefined
      parkThread(this, n, sheet?.comments?.find((c) => c && c.id === p.id))
    }
    for (const [k, v] of sets) {
      const o = push<SetOp>({ ...this.stamp(), op: 'set', n, k, ...(v === undefined ? {} : { v: clone(v) }) })
      this.setReg(n, k, [o.l, o.a])
      if (k === CM_GONE && v === true) (this.stash[n] ??= {})[k] = { v: true, r: [o.l, o.a] }
    }
  }

  /**
   * A whole comment list committed at once (`setSheetProps {comments}`, which
   * only a script does) becomes the thread writes it amounts to, here at its
   * author. As one register it could not be weighed against anybody's part, and
   * the author, whose store takes the list as written, ended up alone with it.
   * The patch is rewritten to the list those writes leave.
   */
  private mintCommentList(doc: DashDoc, p: Extract<Patch, { op: 'setSheetProps' }>, push: <T extends Op>(o: T) => T): void {
    const drops = p.drop?.includes('comments') ?? false
    if (!drops && !Object.hasOwn(p.props, 'comments')) return
    const sheet = doc.sheets.find((s) => s.id === p.sheet) as (Sheet & { comments?: unknown }) | undefined
    if (!sheet) return
    const want = { comments: drops || !Array.isArray(p.props.comments) ? [] : clone(p.props.comments) as unknown[] }
    keyComments(want)
    const now = (x: { comments?: unknown }): Map<string, Comment> => new Map((Array.isArray(x.comments) ? x.comments as Comment[] : [])
      .filter((c) => keyable(idOf(c))).reverse().map((c) => [c.id, c]))
    const next = now(want)
    const scratch = { sheets: [{ ...sheet, comments: clone(sheet.comments) }] } as unknown as DashDoc
    const step = (id: string, comment?: Comment): void => {
      const q: Extract<Patch, { op: 'setComment' }> = { op: 'setComment', sheet: p.sheet, id, comment }
      this.mintThread(scratch, q, push)
      applyPatch(scratch, q)
    }
    for (const id of now(sheet).keys()) if (!next.has(id)) step(id)
    for (const [id, c] of [...next].reverse()) step(id, c)
    const left = (scratch.sheets[0] as { comments?: unknown }).comments
    p.props = { ...p.props }
    delete p.props.comments
    p.drop = p.drop?.filter((k) => k !== 'comments')
    if (left === undefined) p.drop = [...(p.drop ?? []), 'comments']
    else p.props.comments = left
  }

  /** A sheet insert. Minted by localOne's `setSheet` arm (with `insertAt`,
   *  pre-apply) and called directly by the convergence rigs (post-apply). */
  sheetIns(doc: DashDoc, sheet: Sheet, insertAt?: number): InsOp {
    keyComments(sheet)
    const ids = (this.batchSheets ?? doc.sheets.map((s) => s.id)).map((id) => shNode(id))
    let at = ids.indexOf(shNode(sheet.id))
    if (at < 0 && insertAt !== undefined) {
      // PRE-apply (localOne): the sheet is not in the list yet, so make room
      // for it where the store is about to splice it
      at = Math.max(0, Math.min(insertAt, ids.length))
      ids.splice(at, 0, shNode(sheet.id))
    }
    const n = shNode(sheet.id)
    // replaced in place, it keeps its place
    const kept = insertAt === undefined && this.batchSheets && at >= 0 ? this.pos[n]?.o : undefined
    const ord = kept ?? this.keyAround(DOC_NODE, ids, at < 0 ? ids.length : at)
    const o: InsOp = { ...this.stamp(), op: 'ins', n, ord, node: clone(sheet), ...(this.doc.sheets.some((s) => s.id === sheet.id) ? this.heardOf() : {}) }
    for (const ax of ['row', 'col'] as const) this.hidWas[ax].set(sheet.id, this.hidSince(n, ax))
    this.version(sheet.id)
    this.wrote.add(n)
    this.births[n] = [o.l, o.a]
    this.putBack(n, o)
    if (sheet.kind === 'canvas' && tableOf(this.doc, sheet.id)) { const rows = rowNode(sheet.id, 0).slice(0, -1); this.keyed.set(sheet.id, { base: clone(this.base[sheet.id]), rpos: Object.fromEntries(Object.entries(this.rpos).filter(([x]) => x.startsWith(rows))) }) }
    if (sheet.kind === 'table') this.gives_(n, [o.l, o.a])
    this.bear(sheet, [o.l, o.a])
    this.pos[n] = { p: DOC_NODE, o: ord, r: [o.l, o.a] }
    this.dropStash(n, true)
    delete this.attic[sheet.id]
    this.own.delete(sheet.id)
    if (sheet.kind === 'table') {
      this.rids[sheet.id] = clone(sheet.rids)
      this.base[sheet.id] ??= clone(sheet.rids)
      this.seedColumnPos(sheet)
      this.localSheets.push(sheet.id)
    } else delete this.rids[sheet.id]
    return o
  }

  sheetDel(sheetId: string): DelOp {
    const n = shNode(sheetId)
    const o: DelOp = { ...this.stamp(), op: 'del', n, ...this.heardOf() }
    this.tombs[n] = [o.l, o.a]; this.buriedNow = true
    const s = this.doc.sheets.find((x) => x.id === sheetId)
    if (s) this.attic[sheetId] = { ...light(s), name: this.called(s) } as Sheet // (the undo step has the other one)
    return o
  }

  /** ord key for position i within `nodes` under parent `p` */
  private keyAround(p: string, nodes: string[], i: number): string {
    const ordOf = (n: string | undefined) =>
      n && this.pos[n] && this.pos[n].p === p ? this.pos[n].o : undefined
    let lo = ''
    for (let k = i - 1; k >= 0; k--) { const o = ordOf(nodes[k]); if (o) { lo = o; break } }
    let hi = ''
    for (let k = i + 1; k < nodes.length; k++) {
      const o = ordOf(nodes[k])
      if (o && (!lo || o > lo)) { hi = o; break }
    }
    return keyBetween(lo, hi)
  }

  /** Emit ord ops for nodes whose relative order changed: keep a longest
   *  increasing run (by current pos key) untouched, re-key the rest. */
  private diffOrder(nodes: string[], parent: string, push: <T extends Op>(o: T) => T): void {
    if (nodes.some((n) => !this.pos[n])) return // unknown — keyed elsewhere
    const keys = nodes.map((n) => this.pos[n].o + ' ' + n)
    const keep = new Set(longestIncreasing(keys))
    for (let i = 0; i < nodes.length; i++) {
      if (keep.has(i) && this.pos[nodes[i]].p === parent) continue
      let lo = ''
      for (let k = i - 1; k >= 0; k--) {
        const e = this.pos[nodes[k]]
        if (e && e.p === parent) { lo = e.o; break }
      }
      let hi = ''
      for (let k = i + 1; k < nodes.length; k++) {
        if (!keep.has(k)) continue
        const e = this.pos[nodes[k]]
        if (e && e.p === parent && e.o > lo) { hi = e.o; break }
      }
      const ord = keyBetween(lo, hi)
      const o = push<OrdOp>({ ...this.stamp(), op: 'ord', n: nodes[i], ord })
      this.pos[nodes[i]] = { p: parent, o: ord, r: [o.l, o.a] }
    }
  }

  /**
   * After the store applied a LOCAL edit: `ord` ops for columns or tabs this copy
   * shows in an order that its own keys do not give. Two copies that add at one
   * spot mint the SAME key for both, and everybody sorts those by id. No key fits
   * between them, so what was put there got one past both, and only its author saw
   * it in between. Here the second of the two is keyed again, past it. (The kernel
   * does the same: `SyncEngine.untie`, #1392. Rows have a suffix of their own.)
   *
   * Nobody moved that second one, so its stamp is only just past the position it
   * replaces: somebody who drags it meanwhile wins.
   */
  untie(doc: DashDoc): Op[] {
    const ops: Op[] = []
    const walk = (ids: string[], parent: string): void => {
      if (ids.some((id) => this.pos[id]?.p !== parent) || new Set(ids).size < ids.length) return
      let last = '' // as every copy sorts them (rematerialize)
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i], key = `${this.pos[id].o} ${id}`
        if (key > last) { last = key; continue }
        const lo = this.pos[ids[i - 1]].o
        const next = ids.slice(i + 1).find((x) => this.pos[x].o > lo)
        const ord = keyBetween(lo, next ? this.pos[next].o : '')
        const o: OrdOp = { ...this.stamp(), l: this.pos[id].r[0] + 1, op: 'ord', n: id, ord }
        ops.push(o)
        this.pos[id] = { p: parent, o: ord, r: [o.l, o.a] }
        last = `${ord} ${id}`
      }
    }
    walk(doc.sheets.map((s) => shNode(s.id)), DOC_NODE)
    for (const s of doc.sheets) if (s.kind === 'table') walk(s.columns.map((c) => colNode(s.id, c.id)), shNode(s.id))
    return ops
  }

  // --- applying remote ops -------------------------------------------------

  apply(doc: DashDoc, ops: Op[]): ApplyResult { return this.whole(doc, () => this.applyAll(doc, ops)) }
  private applyAll(doc: DashDoc, ops: Op[]): ApplyResult {
    const res: ApplyResult = { changed: false, structure: false }
    this.doc = doc
    this.insertsFirst(doc, ops, res)
    for (const op of ops) this.applyOne(doc, op, res)
    this.reconcileParked(doc)
    this.readAgain(doc)
    if (reconcileComments(this, doc)) res.changed = true
    if (res.structure) this.rematerialize(doc)
    this.hideNow(doc)
    this.writeLines(doc)
    this.snapRids(doc)
    this.checkGaps(doc)
    return res
  }

  /** A copy that was away hears of many inserts at once. Which row is which does not depend
   *  on when it is heard, so they are made together, and everything else after them. */
  private insertsFirst(doc: DashDoc, ops: Op[], res: ApplyResult): void {
    if (ops.length < DashSync.many) return
    const next: Record<string, number> = {}, ids = new Set<string>()
    const made = new Map<string, { sh: string; ax: AxisName; blocks: Map<string, Block>; x: Axis; list: Block[] }>()
    for (const op of ops) {
      if (!op || typeof op !== 'object' || isUnsafeKey(op.a) || (op.a === this.actor && !this.replaying)) continue
      const seen = next[op.a] ?? this.vv[op.a] ?? 0
      if (op.s !== seen + 1) continue
      next[op.a] = op.s
      if (op.op !== 'lin' || isUnsafeOp(op) || !validOp(op) || doc.sheets.some((s) => s.id === op.sh && s.kind !== 'canvas')) continue
      const k = `${op.ax} ${op.sh}`
      let m = made.get(k)
      if (!m) { const y = this.lines.of(op.sh, op.ax), blocks = new Map(y.blocks); m = { sh: op.sh, ax: op.ax, blocks, x: new Axis(y.max, blocks), list: [] }; made.set(k, m) }
      const block = blockOf(op, m.x)
      if (!block || op.b?.some((b) => !this.blocks.has(b) && !ids.has(b))) continue
      m.blocks.set(block.id, block)
      m.list.push(block)
      ids.add(block.id)
    }
    if (ids.size >= DashSync.many) this.relay(doc, [...made.values()].filter((m) => m.list.length).map(({ sh, ax, list }) => ({ sh, ax, s: { blocks: list } })), res)
  }

  private applyOne(doc: DashDoc, op: Op, res: ApplyResult): void {
    if (op.a === this.actor && !this.replaying) return // our own ops are pre-applied at mint time
    // The actor names keys below (`this.vv[op.a]`, `this.gap[op.a] ??= []`)
    // before anything else looks at the op, so it is checked first, and such
    // an op is not even delivered: no honest replica has that actor id.
    if (isUnsafeKey(op.a) || !Number.isSafeInteger(op.s)) return
    const seen = this.vv[op.a] ?? 0
    if (op.s <= seen) return // duplicate
    if (op.s > seen + 1) {
      const g = (this.gap[op.a] ??= [])
      if (!g.some((o) => o.s === op.s)) { g.push(op); g.sort((x, y) => x.s - y.s) }
      return
    }
    this.vv[op.a] = op.s; this.upTo[op.a] = op.l
    if (this.hear(op.l)) { if ((this.gave.size || this.aged.size) && !this.replaying) this.arrives(op); this.applyEffect(doc, op, res) }
    const g = this.gap[op.a]
    while (g && g.length && g[0].s === this.vv[op.a] + 1) {
      const next = g.shift()!
      this.vv[op.a] = next.s; this.upTo[op.a] = next.l
      if (this.hear(next.l)) { if ((this.gave.size || this.aged.size) && !this.replaying) this.arrives(next); this.applyEffect(doc, next, res) }
    }
  }
  /** Move our clock past theirs; false for one no edit can have (it is delivered, with no effect). */
  private hear(l: unknown): boolean {
    if (!Number.isSafeInteger(l) || (l as number) > MAX_L) return false
    this.lamport = heard(l, this.lamport)
    return true
  }

  private applyEffect(doc: DashDoc, op: Op, res: ApplyResult): void {
    // Delivered (the sequence advanced, so no gap and no `need` storm) but
    // without effect. Gap-buffered and parked ops replay through here too.
    if (isUnsafeOp(op) || !validOp(op)) return
    if (op.op !== 'cvc' && op.op !== 'cvz' && op.op !== 'srt') res.more = true
    // One that cannot be carried out takes none of those after it along.
    try { this.effect(doc, op, res) } catch (err) { DashSync.onFailed(err, op) }
  }
  /** an edit of somebody's threw: a fault of ours, for `validOp` let it in */
  static onFailed: (err: unknown, op: Op) => void = (err, op) => console.warn(`[bento-sync] an edit (${op.op}) could not be made, and was left out:`, String((err as Error)?.message ?? err))
  private effect(doc: DashDoc, op: Op, res: ApplyResult): void {
    if (op.op !== 'hid') this.hideNow(doc)
    if (op.op === 'set' && op.of !== undefined && Array.isArray(op.un)) this.takenBy(op.un.flatMap((e) => (Array.isArray(e) && e[1] === op.a ? [[op.of, '', ...e]] : [])), { [op.a]: 1 })
    // names a row somebody else put in, and that has not arrived
    const wait = op.b?.find((b) => !this.blocks.has(b))
    if (wait !== undefined) { this.pend(blockNode(wait), op); return }
    if ((op.op === 'set' ? op.k === 'name' || op.k === 'tableName' : op.op === 'ins' || op.op === 'del' || op.op === 'und' || op.op === 'ord') && /^[sc]/.test((op as { n?: string }).n ?? '')) {
      // it may change which sheet has a name; what waits for the sheet comes after that
      const old = this.names(), later = this.later
      this.later = []
      // (a sheet that this puts in was read by the names as they are with it)
      try { this.takeEffect(doc, op, res); this.rename(doc, old, op.op === 'ins' && op.n[0] === 's' ? new Set([op.n]) : undefined) } finally {
        const l = this.later
        this.later = later
        for (const f of l) f()
      }
    } else this.takeEffect(doc, op, res)
  }
  private passes(n: string, col?: string): void { // (with their notes)
    for (const [k, e] of Object.entries(this.stash[n] ?? {})) if (e.v !== undefined && e.v !== null && e.r[0] > 0 && (col === undefined || keyCol(k) === col) && this.own.get(`${n} ${k}`) !== e) this.past.set(`${n} ${k}`, { ...e })
    for (const o of this.pending[n] ?? []) for (const [m, k, v] of cellsOf(o)) if (v !== null && v !== undefined && o.s > 0) this.past.set(`${m} ${k}`, { v, r: o.op === 'cell' ? stampAt(o, o.rids.indexOf(Number(nodeTail(m)))) : [o.l, o.a], ...(o.op === 'cell' ? noteIn(o, o.col, v) : {}) })
  }
  /** what is to be done when the names of the sheets are settled */
  private later: Array<() => void> | null = null
  private takeEffect(doc: DashDoc, op: Op, res: ApplyResult): void {
    this.heardBy = 'hv' in op ? op.hv : undefined
    if (op.op === 'del' && op.n[0] === 's') this.sheetGone.set(nodeSheet(op.n), op.hv)
    if (op.op === 'set' && op.k === CM_GONE) this.gapsDue = true // (a comment is back)
    if (op.op === 'rins' || op.op === 'ins' || op.op === 'und' || op.op === 'lst') {
      this.gapsDue = true
      // (whoever puts it back may not have heard all of it)
      if (op.op === 'rins') for (const rid of op.rids) this.putBack(rowNode(op.sh, rid), op)
      else if (op.op === 'ins') this.putBack(op.n, op)
      if (op.op === 'rins') for (const rid of op.rids) this.passes(rowNode(op.sh, rid))
      else if (op.op === 'ins' && op.n[0] === 'c') { const c = nodeTail(op.n); this.passes(op.n); for (const n of Object.keys(this.stash)) if (n[0] === 'r' && nodeSheet(n) === nodeSheet(op.n)) this.passes(n, c) }
    }
    switch (op.op) {
      case 'lin': this.applyLin(doc, op, res); break
      case 'lst': this.applyLst(doc, op, res); break
      case 'srt': this.applySrt(doc, op, res); break
      case 'set': if (op.of !== undefined) this.suspect(op.of); this.applySet(doc, op, res); this.dated(op); break
      case 'cell': this.applyCell(doc, op, res); this.dated(op); break
      case 'ovr': this.applyOvr(doc, op, res); this.dated(op); break
      case 'cvc': this.applyCvCell(doc, op, res); break
      case 'cvz': this.applyCvSize(doc, op, res); break
      case 'hid': this.applyHid(doc, op, res); break
      case 'rins': this.applyRins(doc, op, res); if (op.from) for (const x of op.rids) { const n = rowNode(op.sh, x), b = this.births[n]; if (b && b[0] === op.l && b[1] === op.a) this.aged.set(`${n} *`, { r: b, o: writtenAt(op, 1)[0] }) } break
      case 'rdel': this.applyRdel(doc, op, res); if (op.from) for (const x of op.rids) this.buried(rowNode(op.sh, x), op); break
      case 'ins': this.applyIns(doc, op, res); break
      case 'del': this.applyDel(doc, op, res); if (op.from) this.buried(op.n, op); break
      case 'und': this.applyUnd(doc, op, res); break
      case 'ord': this.applyOrd(doc, op, res); break
    }
  }

  private pended = new WeakMap<Op[], { n: number; keys: Set<string> }>()
  private pend(node: string, op: Op): void {
    dbg(node, `PEND ${op.op}@${op.l},${op.a}`)
    // (once: a snapshot brings what waits there, which may wait here too)
    const l = this.pending[node] ??= []
    let had = this.pended.get(l)
    if (!had || had.n !== l.length) this.pended.set(l, had = { n: 0, keys: new Set(l.map((o) => JSON.stringify(o))) })
    had.n = l.length
    const k = JSON.stringify(op)
    if (had.keys.has(k)) return
    had.keys.add(k)
    had.n = l.push(op)
  }

  /**
   * Drain everything parked on a sheet's members.
   *
   * A row that arrives INSIDE a sheet payload has no insert op of its own, so
   * nothing ever fires the per-row drain for it — an override that raced ahead
   * of the sheet stayed parked forever on the replicas that received it early,
   * and only the author kept it. Sheet-level events therefore have to sweep
   * the whole namespace, not just their own node.
   */
  private drainSheet(doc: DashDoc, sheetId: string): void {
    const rows = rowNode(sheetId, 0).slice(0, -1)
    const cols = colNode(sheetId, '')
    for (const node of Object.keys(this.pending)) {
      if (node.startsWith(rows) || node.startsWith(cols)) this.drainPending(doc, node)
    }
  }

  private drainPending(doc: DashDoc, node: string, res?: ApplyResult): void {
    if (this.later) { this.later.push(() => this.drainPending(doc, node, res)); return }
    const ps = this.pending[node]
    if (!ps) return
    delete this.pending[node]
    const r: ApplyResult = res ?? { changed: false, structure: false }
    for (const p of ps) this.applyEffect(doc, p, r)
  }

  /**
   * Retry every parked op after a LOCAL change has been applied.
   *
   * Remote ops park on nodes we have not seen; the drains that release them
   * all hang off remote events. A row brought back by the user's own undo
   * fires none of them, so an override or a cell edit waiting on that row
   * stayed parked forever — on the peers that received it early, and only
   * there (rig seed 57). The session calls this right after the store has
   * applied a local commit; the queue is O(edits) and an op that still cannot
   * land simply parks again.
   */
  settle(doc: DashDoc): ApplyResult { return this.whole(doc, () => this.settleAll(doc)) }
  private settleAll(doc: DashDoc): ApplyResult {
    const res: ApplyResult = { changed: false, structure: false }
    // (snapRids at the foot of this method performs the watermark join)
    this.doc = doc
    for (const id of this.newNames.splice(0)) delete this.want[id]
    if (this.named) { this.rename(doc, this.named, this.wrote); this.named = null }
    this.settleMoves(doc)
    this.settleLines(doc, res)
    // a sheet of ours is back, and lines that were gone may be there again
    if (this.backIn.size) this.recut(doc, this.backIn.has('') ? undefined : this.backIn)
    this.backIn.clear()
    for (const id of this.localSheets.splice(0)) {
      const sheet = tableOf(doc, id)
      if (!sheet) continue
      this.pruneDead(doc, sheet)
      this.replayColumnStash(sheet)
      permuteRows(sheet, this.byKey(id, rleExpand(sheet.rids)))
      this.rids[id] = clone(sheet.rids)
    }
    for (const { sh, rid, birth, named, vals } of this.localRows.splice(0)) {
      const sheet = tableOf(doc, sh)
      if (!sheet || !rleHas(sheet.rids, rid)) continue
      this.replayStashRow(doc, sheet, sh, rid, birth, new Set(named))
      // The remote path's park, for the local one: a value the insert carried
      // for a column that does not exist here has nowhere to go, and applyPatch
      // simply drops it. Park it against the row's birth so the column's
      // arrival can claim it — the author of an insert must end up with the
      // same cells as everyone who received it.
      for (const col of named) {
        if (sheet.data[col]) continue
        const st = this.stash[rowNode(sh, rid)]
        // Same rule as the remote path: a parked write NEWER than this insert
        // out-stamps the insert's claim on the column and must survive it.
        const cur = st?.[vKey(col)]
        if (cur && regNewer(cur.r, birth)) continue
        this.parkVal(rowNode(sh, rid), col, this.mine_(rowNode(sh, rid), vKey(col), vals[col] ?? null, birth))
      }
    }
    for (const { sh, col, rids, vals, said } of this.localBack.splice(0)) {
      const sheet = tableOf(doc, sh), k = vKey(col), on = rids.flatMap((rid, i) => (sheet && rleHas(sheet.rids, rid) && cmpReg(this.reg(rowNode(sh, rid), k) ?? [0, ''], said) === 0 ? [i] : []))
      if (sheet?.data[col]) { if (on.length) this.putVals(doc, sheet, col, on.map((i) => [rids[i], this.mine_(rowNode(sh, rids[i]), k, vals[i], said)] as const)) }
      else for (const i of on) this.parkVal(rowNode(sh, rids[i]), col, this.mine_(rowNode(sh, rids[i]), k, vals[i], said))
    }
    for (const { sh, col, birth, enc, rids, vals, said } of this.localCols.splice(0)) {
      const sheet = tableOf(doc, sh)
      if (!sheet || !sheet.columns.some((c) => c.id === col)) continue
      // The author of a column insert takes the SAME path as everyone who
      // receives it: reset to the encoding, then apply the values the op
      // carries. The store has already written `p.data` here, and if that
      // snapshot was stale (undo of a delete, rows changed since) the author
      // would otherwise be the only participant holding the stale version.
      this.resetColumnValues(doc, sheet, col, birth, enc)
      // (but for what the same step wrote after them: a number column made a link, whose numbers link to nothing)
      const live = rids.flatMap((rid, i) => (rleHas(sheet.rids, rid) && !(said && regNewer(this.reg(rowNode(sh, rid), vKey(col)) ?? said, said)) ? [i] : []))
      if (live.length && sheet.data[col]) {
        this.putVals(doc, sheet, col, live.map((i) => [rids[i], this.mine_(rowNode(sh, rids[i]), vKey(col), vals[i], said ?? birth)] as const))
      }
    }
    for (const node of Object.keys(this.pending)) this.drainPending(doc, node, res)
    this.reconcileParked(doc)
    this.readAgain(doc, false, true)
    if (reconcileComments(this, doc)) res.changed = true
    if (res.structure) this.rematerialize(doc)
    this.hideNow(doc)
    this.writeLines(doc)
    this.snapRids(doc)
    this.gapsDue ||= this.undone
    this.checkGaps(doc)
    this.undone = false
    return res
  }

  // --- property sets --------------------------------------------------------

  private applySet(doc: DashDoc, op: SetOp, res: ApplyResult): void {
    const node = op.n ?? DOC_NODE
    // A peer cannot set this copy's room, identity or permissions — see
    // LOCAL_ONLY_DOC_KEYS. Checked before the register moves only to keep the
    // state free of registers nothing may ever write; mergeSnapshot refuses
    // the same keys, so a stray register would be inert either way.
    if (node === DOC_NODE && isLocalOnlyDocKey(op.k)) return
    // Before the register is consulted: two old builds' lists each say things
    // the other does not, so the older of them is read as well.
    if (node[0] === 's' && op.k === 'comments') { this.applyOldComments(doc, op, res); return }
    if (older(op.l, op.a, this.reg(node, op.k))) return
    if (op.k === 'kind' && op.saw && node[0] === 'c') this.tookBack.delete(node)
    if (isCmNode(node)) { this.applyCm(doc, op, res); return }
    if (node === DOC_NODE) {
      this.setReg(node, op.k, [op.l, op.a])
      writeDocKey(doc, op.k, this.inward(node, op.k, op.v))
      if (op.k.startsWith('names.')) this.foldNameCase(doc, op.k)
      res.changed = true
      return
    }
    // birth gate: an ins is a whole-node assignment, so sets older than the
    // node's (re)birth are superseded everywhere (the register still advances)
    const birth = this.births[node]
    if (birth && !newer(op.l, op.a, birth) && !(this.given && cmpReg([op.l, op.a], birth) === 0)) { this.setReg(node, op.k, [op.l, op.a]); return }
    // …and so is re-inserting the sheet, for its columns
    const sb = node[0] === 's' ? undefined : this.births[shNode(nodeSheet(node))]
    if (sb && !newer(op.l, op.a, sb)) {
      this.setReg(node, op.k, [op.l, op.a])
      if (canvasOf(doc, nodeSheet(node))) this.pend(node, op) // (the dataset may come back, and then it says so: `typedOn`)
      return
    }
    if (this.dead(node)) {
      this.setReg(node, op.k, [op.l, op.a])
      ;(this.stash[node] ??= {})[op.k] =
        op.v === undefined ? { r: [op.l, op.a] } : { v: clone(op.v), r: [op.l, op.a] }
      return
    }
    const sheetId = nodeSheet(node)
    const sheet = doc.sheets.find((s) => s.id === sheetId)
    if (!sheet) { this.pend(shNode(sheetId), op); return }
    let target: Record<string, unknown> | undefined
    if (node[0] === 's') target = sheet as unknown as Record<string, unknown>
    else {
      if (sheet.kind !== 'table') { this.pend(node, op); return } // (it is a spreadsheet by now, and may be a dataset again)
      target = sheet.columns.find((c) => c.id === nodeTail(node)) as unknown as Record<string, unknown> | undefined
      if (!target) { this.pend(node, op); return }
    }
    this.setReg(node, op.k, [op.l, op.a])
    this.putKey(node, target, op.k, this.inward(node, op.k, op.v))
    if (node[0] === 's' && (op.k === 'rowOutline' || op.k === 'colOutline')) this.rehide(doc, sheetId, op.k === 'rowOutline' ? 'row' : 'col')
    res.changed = true
    if (node[0] === 's') res.structure = true // sheet name/frozen/condfmt all relayout
  }

  /**
   * One part of a comment thread (commentsync.ts). The sheet is the only real
   * node involved, so it is the only gate: one that is not here yet parks the
   * op (a deleted one is here, §6.3), and a part older than the sheet's
   * (re)birth is superseded by the payload that birth carried — `cvc`'s rules.
   */
  private applyCm(doc: DashDoc, op: SetOp, res: ApplyResult): void {
    const node = op.n!
    if (!isPartOp(node, op.k, op.v, op.l)) return
    const sn = shNode(nodeSheet(node))
    const sheetHere = doc.sheets.some((s) => s.id === nodeSheet(node))
    if (!sheetHere) { this.pend(sn, op); return }
    this.setReg(node, op.k, [op.l, op.a])
    const birth = this.births[sn]
    if (birth && !newer(op.l, op.a, birth)) return
    if (applyCommentPart(this, doc, node, op.k, op.v, [op.l, op.a])) res.changed = true
  }

  /** A whole comment list, from a build that has no thread parts: see
   *  commentsync.ts, "a build from before this file". */
  private applyOldComments(doc: DashDoc, op: SetOp, res: ApplyResult): void {
    const sn = op.n!
    const sheet = doc.sheets.find((s) => s.id === nodeSheet(sn))
    if (!sheet) { this.pend(sn, op); return }
    const birth = this.births[sn]
    // Gone, or reborn since: the registers still advance and nothing is drawn,
    // as for one part (applyCm), or replicas that saw it sooner would differ.
    const draw = birth && !newer(op.l, op.a, birth) ? null : sheet
    this.mergeOldComments(doc, nodeSheet(sn), draw, op.v, [op.l, op.a], res)
  }

  private mergeOldComments(
    doc: DashDoc, sh: string, draw: Sheet | null, list: unknown, r: Reg, res: ApplyResult,
    skip?: (node: string, key: string) => boolean,
  ): void {
    const have = (draw as { comments?: unknown } | null)?.comments
    mergeOldList(this.regs, sh, have, list, r, (node, key, v, at) => {
      if (isUnsafeKey(node) || isUnsafeKey(key)) return
      this.setReg(node, key, at)
      if (draw && applyCommentPart(this, doc, node, key, v, at)) res.changed = true
    }, skip)
  }

  // --- cells ----------------------------------------------------------------

  private applyCell(doc: DashDoc, op: CellOp, res: ApplyResult): void {
    this.takesBack(op)
    if (op.from && op.a !== this.actor && this.mine.size) this.look = true
    const sheet = tableOf(doc, op.sh)
    // A missing sheet is two different situations and they must not be
    // conflated: DEAD means every replica will agree it is gone, so the op is
    // book-kept and dropped; ABSENT means its insert is still in flight, so
    // the op waits (applyDel/applyIns both drain this queue).
    if (!sheet && !this.dead(shNode(op.sh))) { this.pend(shNode(op.sh), op); return }
    // The COLUMN is the other half of a cell's identity, so it gates the op the
    // same way the sheet does. Absent-and-not-dead means its insert is still in
    // flight: pend WITHOUT advancing any register, or the drained op would find
    // its own register already recorded and skip itself — the value would be
    // dropped on this replica and kept on the sender's, which is how one
    // workbook ends up with a number the other has never heard of.
    if (sheet && !sheet.columns.some((c) => c.id === op.col)) {
      if (!this.dead(colNode(op.sh, op.col))) { this.pend(colNode(op.sh, op.col), op); return }
    }
    // A column insert carries the whole column's values, so it is a whole-node
    // assignment for every cell in it: writes older than the (re)birth lose,
    // exactly as they do against a row's birth.
    if (op.hv && !op.re && sheet && this.typed.size && this.onTaken) {
      const c_ = sheet.columns.find((x) => x.id === op.col), at = new Map(op.rids.map((x, i) => [x, this.readsAs(this.inOp(op, op.col, i), c_)])), d = sheet.data[op.col]
      this.takenIn(sheet, 'type', (rid, c) => { const x = this.reg(rowNode(op.sh, rid), vKey(c)); return c === op.col && at.has(rid) && !!x && newer(op.l, op.a, x) && !!d && String(readCell(d, rleIndex(sheet.rids, rid)) ?? '') !== String(at.get(rid) ?? '') }, undefined, op.hv)
    }
    const colBirth = this.births[colNode(op.sh, op.col)]
    const colDead = this.dead(colNode(op.sh, op.col))
    // A column insert is a whole-column event: writes minted before it are
    // superseded, exactly as a row insert supersedes writes to the row.
    // The SHEET's (re)birth is a whole-node assignment too — an undone sheet
    // delete re-inserts the sheet as its deleter saw it (docs/dash-collab.md
    // §6.3) — so a write minted before it is superseded however late it
    // arrives, and one minted after it that lands while the sheet is still
    // dead HERE parks on the row and replays when the re-insert arrives
    // (reconcileParked). Without either half, the cell's value depended on
    // whether the write arrived before or after the undo.
    const sheetBirth = this.births[shNode(op.sh)]
    const sheetDead = !sheet && this.dead(shNode(op.sh))
    const live: Array<readonly [number, Val]> = []
    const at_ = stampsOf(op); let ages: Reg[] | undefined
    for (let i = 0; i < op.rids.length; i++) {
      const rid = op.rids[i], at = at_[i], superseded = colBirth !== undefined && !regNewer(at, colBirth)
      const node = rowNode(op.sh, rid)
      const key = vKey(op.col)
      if (older(at[0], at[1], this.reg(node, key))) { this.unheard(node, key, this.inOp(op, op.col, i, at), (ages ??= writtenAt(op, op.rids.length))[i], op); this.under_(node, key, this.inOp(op, op.col, i, at), ages[i]); continue }
      // (a dataset that is put in again says nothing of a row that was deleted then: what is in the row waits for it, or is there)
      if (sheetBirth && !regNewer(at, sheetBirth) && this.withSheet(node)) { this.setReg(node, key, at); continue }
      if (sheetDead) {
        this.setReg(node, key, at)
        this.parkVal(node, op.col, this.inOp(op, op.col, i, at))
        continue
      }
      // The row's insert supersedes older writes ONLY into the columns it
      // carried; a write into any other column is untouched by it.
      const birth = this.births[node]
      if (birth && !regNewer(at, birth) && this.rowNames(node, op.col) && !(this.given && cmpReg(at, birth) === 0)) {
        this.setReg(node, key, at)
        continue
      }
      if (this.dead(node)) {
        this.setReg(node, key, at)
        this.parkVal(node, op.col, this.inOp(op, op.col, i, at))
        continue
      }
      if (!sheet || superseded) { this.setReg(node, key, at); if (sheet && superseded) this.passed_(op.sh, rid, op.col, this.inOp(op, op.col, i, at), (ages ??= writtenAt(op, op.rids.length))[i]); continue }
      if (colDead) {
        // Buried HERE — but an undo may already have revived it elsewhere, and
        // this write may out-stamp that revival, in which case the replicas
        // that got them the other way round keep it. So advance the register
        // (states converge) and PARK the op on the column: if the column comes
        // back the write replays, and if it does not the op simply never runs.
        // Dropping it instead cost exactly one replica exactly one number.
        this.setReg(node, key, at)
        // (one that came with its row, given back, is as old as the row: as an edit it would be taken for one from before it the next time)
        if (birth && cmpReg(at, birth) === 0) this.parkVal(node, op.col, this.inOp(op, op.col, i, at))
        else this.pend(colNode(op.sh, op.col), some(op, [i]))
        continue
      }
      if (!rleHas(sheet!.rids, rid)) {
        // the row's insert has not arrived yet (cross-actor delivery race)
        this.pend(node, some(op, [i]))
        continue
      }
      this.setReg(node, key, at)
      live.push([rid, this.inOp(op, op.col, i, at)])
    }
    if (!live.length || !room(sheet!, op.col)) return
    this.putVals(doc, sheet!, op.col, live)
    res.changed = true
  }

  private applyOvr(doc: DashDoc, op: OvrOp, res: ApplyResult): void {
    const sheet = tableOf(doc, op.sh)
    if (!sheet && !this.dead(shNode(op.sh))) { this.pend(shNode(op.sh), op); return }
    const cols = new Set(op.keys.map((k) => k.slice(0, k.indexOf(':'))))
    for (const c of cols) {
      if (sheet && !sheet.columns.some((x) => x.id === c) && !this.dead(colNode(op.sh, c))) {
        this.pend(colNode(op.sh, c), op)
        return
      }
    }
    const keys: string[] = []
    const vals: Array<CellOverride | null> = []
    for (let i = 0; i < op.keys.length; i++) {
      const k = op.keys[i]
      const col = k.slice(0, k.indexOf(':'))
      const rid = Number(k.slice(k.indexOf(':') + 1))
      const node = rowNode(op.sh, rid)
      // Per HALF, exactly as applyCvCell does: the content register and the
      // presentation register race independently, so every gate below has to
      // be asked twice and may answer differently for the two. `mask` collects
      // the halves that survive all of them; the payload is whole, so a half
      // that loses simply is not taken from it.
      let mask = 0
      const halves: Array<[1 | 2, string]> = [[1, oKey(col)], [2, oPKey(col)]]
      let pended = false
      for (const [half, key] of halves) {
        if (!(op.m[i] & half)) continue
        if (older(op.l, op.a, this.reg(node, key))) continue
        // the sheet's re-insert, and a sheet that is gone: applyCell's two rules
        const sb = this.births[shNode(op.sh)]
        if (sb && !newer(op.l, op.a, sb)) { this.setReg(node, key, [op.l, op.a]); continue }
        if (!sheet) {
          this.setReg(node, key, [op.l, op.a])
          ;(this.stash[node] ??= {})[key] = { v: clone(op.v[i]), r: [op.l, op.a] }
          continue
        }
        // Overrides are not carried by a row insert, but a row's DEATH takes
        // them with it (killRowOverrides), so a rebirth does supersede an older
        // one — no `rnamed` exception here, unlike cell values.
        const birth = this.births[node]
        if (birth && !newer(op.l, op.a, birth)) { this.setReg(node, key, [op.l, op.a]); continue }
        if (this.dead(node)) {
          this.setReg(node, key, [op.l, op.a])
          ;(this.stash[node] ??= {})[key] = { v: clone(op.v[i]), r: [op.l, op.a] }
          continue
        }
        const cb = this.births[colNode(op.sh, col)]
        if (cb && !newer(op.l, op.a, cb)) { // superseded
          this.setReg(node, key, [op.l, op.a])
          if (this.cameBack.has(node)) this.late.push({ op: { ...op, keys: [k], v: [op.v[i]], m: [op.m[i]], ...(op.from ? { from: runsOf(writtenAt(op, op.keys.length * 2).slice(2 * i, 2 * i + 2)) } : {}) }, g: { r: cb, l: cb[0], hv: {} } })
          continue
        }
        if (this.dead(colNode(op.sh, col))) { // buried here — park it, see applyCell
          this.setReg(node, key, [op.l, op.a])
          if (!pended) {
            this.pend(colNode(op.sh, col), { ...op, keys: [k], v: [op.v[i]], m: [op.m[i]] })
            pended = true
          }
          continue
        }
        if (!rleHas(sheet.rids, rid)) {
          // The row is not here yet: queue the WHOLE key (both claimed halves)
          // once and leave every register alone, so the replay re-runs these
          // same gates against the state the row's insert brings with it.
          if (!pended) { this.pend(node, { ...op, keys: [k], v: [op.v[i]], m: [op.m[i]] }); pended = true }
          mask = 0
          break
        }
        this.setReg(node, key, [op.l, op.a])
        mask |= half
      }
      if (!mask || !sheet) continue
      keys.push(k)
      vals.push(ovMerge(sheet.cells?.[k], mask & 1 ? this.inward(node, oKey(col), op.v[i]) as CellOverride | null : op.v[i], mask))
    }
    if (!keys.length) return
    applyPatch(doc, { op: 'setOverrides', sheet: op.sh, keys, v: clone(vals), dropEmpty: true })
    res.changed = true
  }

  // --- spreadsheet cells ----------------------------------------------------

  /** A spreadsheet write: per-(address, half) LWW on the sheet node. A sheet that is not here
   *  yet means its insert is still in flight, so the op waits for it. */
  private applyCvCell(doc: DashDoc, op: CvCellOp, res: ApplyResult): void {
    if (this.waits(doc, op)) return
    const b = this.placing(doc, op.sh)
    op.keys.forEach((k, i) => { for (const half of [1, 2]) if (op.m[i] & half) this.place(b, half === 1 ? cvKey(k) : cvPKey(k), op.v[i], half === 1 && op.at ? op.at[i] : [op.l, op.a]) })
    this.write(doc, b, res)
    if (op.mv && op.hv) this.moved(op)
  }

  /** An edit of a spreadsheet that is not here, or is another kind of sheet here still: whoever made
   *  it had heard of an insert that has not arrived. (Older than the sheet as it is, it is of a
   *  version before.) */
  private waits(doc: DashDoc, op: CvCellOp | CvSizeOp | LstOp | LinOp | SrtOp): boolean {
    const s = doc.sheets.find((x) => x.id === op.sh), b = this.births[shNode(op.sh)]
    if (s?.kind === 'canvas') return false
    if (!s || !b || newer(op.l, op.a, b)) this.pend(shNode(op.sh), op)
    return true
  }

  // --- the one way into a cell (docs/dash-collab.md §6.9b) --------------------

  private placing(doc: DashDoc, sh: string): Placing { return { sh, n: shNode(sh), cx: this.cx(), sheet: canvasOf(doc, sh), cells: new Map(), cols: {}, rows: {} } }
  /** what a register of a spreadsheet shows here now: half a cell, or a size */
  private shows(b: Placing, key: string, at: string): unknown {
    if (key[0] === 'w') return at in b.cols ? b.cols[at] : b.sheet?.cols?.[at]
    if (key[0] === 'h') return at in b.rows ? b.rows[at] : b.sheet?.rows?.[at]
    const c = b.cells.has(at) ? b.cells.get(at) : b.sheet?.cells[at]
    return hasHalf(c, key[0] === 'p') ? this.kept(b.n, key, c) : null
  }
  /**
   * A value of a spreadsheet (in identities) and the edit that wrote it. An older one than what
   * is known: nothing. A newer one is taken. The same one is taken only where it is missing
   * (`how` 'lost'), or because it is being moved, not written ('moved').
   */
  private place(b: Placing, key: string, v: unknown, r: Reg, how: 'new' | 'lost' | 'moved' = 'new'): void {
    const { n, sh } = b, reg = this.reg(n, key), birth = this.births[n]
    if (r[0] && (!reg || regNewer(r, reg))) {
      const at = `${n} ${key}`, over = this.over.get(at), again = reg?.[1] === this.actor && r[1] !== this.actor && this.saysSame(b, key, v)
      this.setReg(n, key, clone(r))
      if (again) { this.echo.set(at, r); if (over === undefined) this.over.delete(at); else this.over.set(at, over) }
    }
    if (birth && regNewer(birth, r)) return // the sheet was put in whole since
    const had = reg && (!birth || regNewer(reg, birth)) ? reg : birth ?? [0, '']
    const c = cmpReg(r, had)
    // (what this person made follow, or cut, was written by somebody at the same moment: an undo has to know, `whose`)
    if (c < 0 && r[1].includes('!') && byOf(r) === this.actor && byOf(had) !== this.actor) this.outdone.set(`${n} ${key}`, whenOf(r))
    if (c < 0 || (c === 0 && how === 'new')) return
    if (!b.sheet) return
    const size = key[0] === 'w' || key[0] === 'h', k = cvAddr(key)
    const at = size ? b.cx.sizeAt(sh, key[0] + k)?.slice(1) ?? null : b.cx.addr(sh, k)
    if (c === 0 && how === 'lost') {
      if (v === null || v === undefined) return
      const mine = at === null ? this.parked(n, key)?.v : this.shows(b, key, at)
      // Two values under one stamp (a damaged file, somebody's bad intent): the same one for
      // everybody, whoever hears of which first.
      if (mine !== null && mine !== undefined && rank(halfOf(key, v)) <= rank(halfOf(key, mine))) return
    }
    const st = this.stash[n]
    if (st) delete st[key]
    if (at === null) { this.keep(n, key, v, r); return }
    if (size) { (key[0] === 'w' ? b.cols : b.rows)[at] = (v ?? null) as number | null; return }
    const half = key[0] === 'g' ? 1 : 2
    b.cells.set(at, cvMerge((b.cells.has(at) ? b.cells.get(at) : b.sheet.cells[at]) ?? undefined, (half === 1 ? this.inward(n, key, v) : v ?? null) as CanvasCell | null, half))
  }
  /** Is this what the cell says already? (A renamed tab goes out with the formulas that name it.) */
  private saysSame(b: Placing, key: string, v: unknown): boolean {
    const at = key[0] === 'g' ? b.cx.addr(b.sh, cvAddr(key)) : null, had = at === null ? null : halfOf(key, this.shows(b, key, at)) as CanvasCell | null, now = halfOf(key, v) as CanvasCell | null
    return typeof had?.f === 'string' && typeof now?.f === 'string' && rank({ ...had, f: b.cx.spelled(had.f, b.sh) }) === rank({ ...now, f: b.cx.spelled(now.f, b.sh) })
  }
  /** parks a value; one that is nothing needs no parking, its stamp says it */
  private keep(n: string, key: string, v: unknown, r: Reg): void {
    v = halfOf(key, v)
    if (v !== null && v !== undefined) (this.stash[n] ??= {})[key] = { v: clone(v), r: clone(r) }
    else if (this.stash[n]) delete this.stash[n][key]
  }
  /** what is parked for lines that are there now goes back into them */
  private unpark(b: Placing): void {
    for (const [key, e] of Object.entries(this.stash[b.n] ?? {})) {
      if (!isCvKey(key)) continue
      if (!this.parked(b.n, key)) { delete this.stash[b.n]![key]; continue } // written over since
      const k = cvAddr(key)
      if ((key[0] === 'w' || key[0] === 'h' ? b.cx.sizeAt(b.sh, key[0] + k) : b.cx.addr(b.sh, k)) !== null) this.place(b, key, e.v, e.r, 'moved')
    }
    if (this.stash[b.n] && !Object.keys(this.stash[b.n]).length) delete this.stash[b.n]
  }
  /** …and all of it into the document */
  private write(doc: DashDoc, b: Placing, res: ApplyResult): void {
    if (this.stash[b.n] && !Object.keys(this.stash[b.n]).length) delete this.stash[b.n]
    const cells = Object.fromEntries([...b.cells].filter(([k, c]) => c || k in b.sheet!.cells))
    if (Object.keys(cells).length) { applyPatch(doc, { op: 'setCanvasCells', sheet: b.sh, cells: clone(cells) }); res.changed = true }
    const cols = Object.keys(b.cols).length > 0, rows = Object.keys(b.rows).length > 0
    if (cols || rows) {
      applyPatch(doc, { op: 'setCanvasSizes', sheet: b.sh, ...(cols ? { cols: b.cols } : {}), ...(rows ? { rows: b.rows } : {}) })
      res.changed = res.structure = true // widths and heights are layout, not paint
    }
  }
  private unparkAll(doc: DashDoc, res: ApplyResult): void {
    for (const n of Object.keys(this.stash)) {
      if (n[0] !== 's' || !canvasOf(doc, nodeSheet(n))) continue
      const b = this.placing(doc, nodeSheet(n))
      this.unpark(b)
      this.write(doc, b, res)
    }
  }
  /**
   * What an undo step says was in the lines it brings back, of cells of which nothing is known:
   * nobody has written or cleared them (a register would say so), nothing is parked, the sheet did
   * not come in whole since, and the state is all there (`partial`). It is then written, as an edit.
   */
  private offer(p: CanvasShift, was: Codec): Record<string, unknown> {
    const n = shNode(p.sheet), out: Record<string, unknown> = {}
    if (this.births[n] || this.partial) return out
    const cx = this.cx(), here = (k: string): boolean => (k[0] === 'w' || k[0] === 'h' ? was.sizeAt(p.sheet, k[0] + cvAddr(k)) : was.addr(p.sheet, cvAddr(k))) !== null
    const take = (key: string, v: () => unknown): void => { if (!this.gaps[n]?.[key] && !this.reg(n, key) && !this.parked(n, key) && !here(key)) out[key] = halfOf(key, v()) }
    for (const [k, c] of Object.entries(p.restore ?? {})) {
      const id = cx.key(p.sheet, k)
      for (const pres of [false, true]) if (hasHalf(c, pres)) take(pres ? cvPKey(id) : cvKey(id), () => this.told(cx, n, cvKey(id), c, p.sheet))
    }
    for (const [w, bag] of [['w', p.restoreSizes?.cols], ['h', p.restoreSizes?.rows]] as const) for (const [k, v] of Object.entries(bag ?? {})) take(cvZKey(w, cx.sizeKey(p.sheet, w + k).slice(1)), () => v)
    for (const [k, v] of Object.entries(p.away ?? {})) take(k, () => v)
    return out
  }
  /** …these, already in identities */
  private mintParked(sh: string, vals: Record<string, unknown>, ops: Op[]): void {
    const n = shNode(sh), cells = Object.keys(vals).filter((k) => k[0] === 'g' || k[0] === 'p'), sizes = Object.keys(vals).filter((k) => k[0] === 'w' || k[0] === 'h')
    const send = (o: Op, keys: string[]): void => {
      for (const k of keys) { this.setReg(n, k, [o.l, o.a]); this.keep(n, k, vals[k], [o.l, o.a]) }
      const named = [...blocksIn(o)].filter((b) => this.blocks.has(b))
      ops.push(named.length ? { ...o, b: named } : o)
    }
    if (cells.length) send({ ...this.stamp(), op: 'cvc', sh, keys: cells.map(cvAddr), v: cells.map((k) => clone(vals[k]) as CanvasCell), m: cells.map((k) => (k[0] === 'g' ? 1 : 2)) }, cells)
    if (sizes.length) send({ ...this.stamp(), op: 'cvz', sh, keys: sizes.map((k) => k[0] + cvAddr(k)), v: sizes.map((k) => vals[k] as number) }, sizes)
  }
  /** what is parked for these lines, edit by edit */
  private parkedIn(n: string, ax: AxisName, ids: readonly LineRun[]): Array<[Reg, Record<string, unknown>]> {
    const by = new Map<string, [Reg, Record<string, unknown>]>(), has = within(ids), cx = this.cx(), lineOf = (k: string): LineId | null | undefined => { const i = idsOf(k); return i && (ax === 'row' ? this.lines.rowOf(nodeSheet(n), i[0], i[1]) : i[1]) }
    for (const [key, e] of Object.entries(this.stash[n] ?? {})) {
      if (!isCvKey(key) || e.v === null || e.v === undefined || !this.parked(n, key)) continue
      const k = cvAddr(key), id = key[0] === 'g' || key[0] === 'p' ? lineOf(k) : (key[0] === 'h') === (ax === 'row') ? sizeLine(key[0] + k) : null
      if (id === null || id === undefined || !has(id)) continue
      // (nobody else has it, and the row it is in is still deleted)
      if (this.own.get(`${n} ${key}`) === e && this.where(nodeSheet(n), key, cx) === null) continue
      const at = `${e.r[0]} ${e.r[1]}`
      ;(by.get(at) ?? by.set(at, [clone(e.r), {}]).get(at)!)[1][key] = clone(e.v)
    }
    return [...by.values()]
  }

  private word(op: HidOp): void {
    for (const [list, on] of [[op.hide, true], [op.show, false]] as const) if (list?.length) this.hid = this.hid.with(op.sh, op.ax, this.hid.of(op.sh, op.ax).withRuns(list, on, op.l, op.a))
  }
  private applyHid(doc: DashDoc, op: HidOp, res: ApplyResult): void {
    const n = shNode(op.sh)
    if (!doc.sheets.some((s) => s.id === op.sh)) { this.pend(n, op); return }
    this.word(op)
    this.toHide.set(`${op.ax} ${op.sh}`, [op.sh, op.ax])
    res.changed = res.structure = true
  }
  /** sheets of which something was said to be hidden, to be done once for all of a batch */
  private toHide = new Map<string, [string, AxisName]>()
  private hideNow(doc: DashDoc): void {
    if (!this.toHide.size) return
    const l = [...this.toHide.values()]
    this.toHide.clear()
    for (const [sh, ax] of l) this.rehide(doc, sh, ax)
  }
  /** the clock of the field's hidden lines as a whole */
  hidSince(n: string, ax: AxisName): Reg {
    const f = this.reg(n, OUTLINE[ax]), b = this.births[n]
    return f && b ? (regNewer(b, f) ? b : f) : f ?? b ?? [0, '']
  }
  /** Lines that are about to go: which of them are hidden by the field as a whole is kept
   *  as a word on each, as old as the field. */
  private keepHidden(sheet: CanvasSheet, ax: AxisName, ids: readonly LineRun[], x: Axis): void {
    const l = this.hidSince(shNode(sheet.id), ax)
    const now = outlineOf(sheet, ax === 'row' ? 'rows' : 'cols').hidden.flatMap(([a, b]) => x.runs(a, b - a + 1)), going = now.length ? both(now, ids) : []
    if (going.length) this.hid = this.hid.with(sheet.id, ax, this.hid.of(sheet.id, ax).withRuns(going, true, l[0], l[1]))
  }
  /** `hidSince` of a sheet about to be put in again, as it was before that */
  private hidWas: Record<AxisName, Map<string, Reg>> = { row: new Map(), col: new Map() }
  hideGone(sh: string, key: string, gone: readonly LineRun[], at: Reg): void {
    if (gone.length) this.word({ op: 'hid', sh, ax: key === 'rowOutline' ? 'row' : 'col', hide: gone as LineRun[], a: at[1], s: 0, l: at[0] })
  }
  /** Put every word on this axis that is later than the field it belongs to onto the sheet. */
  private rehide(doc: DashDoc, sh: string, ax: AxisName): boolean {
    const said = this.hid.of(sh, ax), sheet = said.plain ? undefined : canvasOf(doc, sh), n = shNode(sh)
    if (!sheet) return false
    const since = this.hidSince(n, ax), x = this.lines.of(sh, ax)
    const hide: Array<[number, number]> = [], show: Array<[number, number]> = []
    for (const w of said.words()) if (!older(w.at[0], w.at[1], since)) (w.on ? hide : show).push(...x.places(w.id, w.n))
    const back = applyHide(sheet, { axis: ax, hide, show })
    return !!(back.hide || back.show)
  }

  private applyCvSize(doc: DashDoc, op: CvSizeOp, res: ApplyResult): void {
    if (this.waits(doc, op)) return
    const b = this.placing(doc, op.sh)
    op.keys.forEach((k, i) => this.place(b, cvZKey(k[0] as 'w' | 'h', k.slice(1)), op.v[i], [op.l, op.a]))
    this.write(doc, b, res)
  }

  // --- rows -----------------------------------------------------------------

  /**
   * A row's fractional order key.
   *
   * Explicit for inserted rows; DERIVED for the rows that came with the sheet,
   * from their position in the adopted baseline. That derivation is the reason
   * a million-row workbook costs nothing to sync until somebody edits it.
   */
  /** Exposed for the convergence rig's sortedness invariant — not an app
   *  surface. The rig asserts, after every apply, that a sheet's `rids` really
   *  is sorted by (key, rid); a binary search over a list that is not sorted
   *  lands anywhere, which is how row order diverges while every register
   *  agrees. */
  rowOrderKey(sh: string, rid: number): string { return this.rowKey(sh, rid) }

  private rowKey(sh: string, rid: number): string {
    const explicit = this.rpos[rowNode(sh, rid)]
    if (explicit !== undefined) return explicit
    const b = this.base[sh]
    if (b) {
      const i = rleIndex(b, rid)
      if (i >= 0) return spreadKey(i, rleCount(b))
    }
    // No baseline (state discarded, or a hand-built sheet): fall back to the
    // rid itself so the order is at least stable and total. Padded so that 9
    // sorts before 10 — an unpadded number sorts lexicographically and would
    // put row 10 before row 9.
    return `~${String(rid).padStart(12, '0')}`
  }

  /** where a key belongs in a sheet's live sequence (binary search: the list is
   *  always sorted by (key, rid), and rleAt walks runs, not rows) */
  private rowIndexFor(sheet: TableSheet, sh: string, key: string, rid: number): number {
    const after = (at: number): boolean => {
      const other = rleAt(sheet.rids, at)
      const k = this.rowKey(sh, other)
      return k < key || (k === key && other < rid)
    }
    let lo = 0
    let hi = rleCount(sheet.rids)
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (after(mid)) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  /**
   * Move a row that is already in the sheet to where its (new) key says it
   * belongs.
   *
   * Only a resurrection can change a live row's key, so this is rare — but it
   * has to rebuild the column arrays, because a row's VALUES are addressed by
   * position and moving the rid alone would hand every row below the move
   * somebody else's numbers. `permuteRows` is the same routine the snapshot
   * merge uses: one pass per column, dictionaries kept intact, `pack` columns
   * left alone.
   */
  private relocateRow(sheet: TableSheet, sh: string, rid: number): void {
    const flat = rleExpand(sheet.rids)
    const at = flat.indexOf(rid)
    if (at < 0) return
    flat.splice(at, 1)
    const key = this.rowKey(sh, rid)
    let lo = 0
    let hi = flat.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      const other = flat[mid]
      const k = this.rowKey(sh, other)
      if (k < key || (k === key && other < rid)) lo = mid + 1
      else hi = mid
    }
    if (lo === at) return
    flat.splice(lo, 0, rid)
    permuteRows(sheet, flat)
  }

  /** The rows of this edit that are not here yet, put in together and empty, each where its key says. One by one,
   *  every row moves all that is below it: ten thousand of them took half a minute. */
  private rowsAtOnce(doc: DashDoc, sheet: TableSheet, op: RinsOp, stamp: Reg): Set<number> | null {
    const at = new Map<number, string>()
    op.rids.forEach((rid, i) => {
      const node = rowNode(op.sh, rid), birth = this.births[node], tomb = this.tombs[node]
      if (at.has(rid) || rleHas(sheet.rids, rid) || (birth && cmpReg(stamp, birth) < 0) || (tomb && !regNewer(stamp, tomb))) return
      at.set(rid, op.ord[i])
    })
    if (at.size < 2 || at.size < op.rids.length) return null
    const rows = rleExpand(sheet.rids), come = [...at].sort((x, y) => (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : x[0] - y[0])), to: number[] = []
    let i = 0
    for (const [n, [rid, key]] of come.entries()) {
      while (i < rows.length) { const k = this.rowKey(op.sh, rows[i]); if (k < key || (k === key && rows[i] < rid)) i++; else break }
      to.push(i + n)
    }
    applyPatch(doc, { op: 'insertRows', sheet: op.sh, rids: come.map(([rid]) => rid), at: to })
    return new Set(at.keys())
  }

  private applyRins(doc: DashDoc, op: RinsOp, res: ApplyResult): void {
    const sheet = tableOf(doc, op.sh)
    const stamp: Reg = [op.l, op.a]
    if (!sheet && !this.dead(shNode(op.sh))) { this.pend(shNode(op.sh), op); return }
    // as for a column (applyIns): the sheet's own re-insert is newer
    const sb = this.births[shNode(op.sh)]
    const superseded = !!sb && !newer(op.l, op.a, sb)
    if (!sheet && !superseded) this.pend(shNode(op.sh), op)
    const made = sheet && !superseded ? this.rowsAtOnce(doc, sheet, op, stamp) : null
    for (let i = 0; i < op.rids.length; i++) {
      const rid = op.rids[i]
      const node = rowNode(op.sh, rid)
      const birth = this.births[node]
      const fresh = !!made?.has(rid)
      const parked = !!birth && cmpReg(stamp, birth) === 0 && !!sheet && (fresh || !rleHas(sheet.rids, rid))
      if (birth && !newer(op.l, op.a, birth) && !parked) {
        // an older create: it says something only of the columns that the newer one did not name, as an edit of them would
        for (const [col, arr] of Object.entries(op.vals ?? {})) if (cmpReg(stamp, birth) !== 0 && !this.rowNames(node, col)) this.applyCell(doc, { a: op.a, s: op.s, l: op.l, op: 'cell', sh: op.sh, col, rids: [rid], v: [arr[i] ?? null], ...notes(col, noteIn(op, col, arr[i])) }, res)
        continue
      }
      const wasKey = this.rpos[node]
      this.bornAgain(node, stamp, Object.keys(op.vals ?? {}))
      // (it came with the sheet, which says its place: whoever had heard of it before the sheet has it there)
      if (superseded && sheet && rleHas(sheet.rids, rid) && rleHas(this.base[op.sh] ?? [], rid)) { res.changed = true; this.drainPending(doc, node); continue }
      this.rpos[node] = op.ord[i]
      res.changed = true
      res.structure = true
      // A delete still out-stamps this insert. The key is recorded above
      // regardless, so ops waiting on this row can resolve now.
      if (superseded && sheet && rleHas(sheet.rids, rid)) { // it came with the sheet: only its place is news
        if (wasKey !== op.ord[i]) this.relocateRow(sheet, op.sh, rid)
        this.drainPending(doc, node)
        continue
      }
      if (!sheet || this.dead(node) || superseded) {
        // (deleted since: what it brings is as old as it is, and waits with the row)
        if (sheet && !superseded) for (const col of Object.keys(op.vals ?? {})) {
          const r = this.reg(node, vKey(col)), cur = this.stash[node]?.[vKey(col)]
          if (!(r && regNewer(r, stamp)) && !(cur && regNewer(cur.r, stamp))) this.parkVal(node, col, this.inOp(op, col, i))
        }
        this.drainPending(doc, node)
        continue
      }
      // AN INSERT IS A WHOLE-ROW ASSIGNMENT, and until now it only said so to
      // ops that arrived AFTER it. `applyOvr` has always refused an override
      // older than the row's birth ("a row's DEATH takes its overrides with
      // it, so a rebirth supersedes an older one") — but nothing swept the
      // overrides ALREADY IN THE DOCUMENT when a rebirth landed on a replica
      // that had applied them first. So the same override survived on whoever
      // heard the write before the resurrection and vanished on everybody
      // else: identical registers, identical births and tombs, one workbook
      // with an extra hand correction. Found at ACTORS=4 once the rig started
      // racing override CONTENT against override PRESENTATION (seed 520 of
      // SEEDS=800 STEPS=300); it is not a fault of that split — the same hole
      // is reachable with the single register, it simply needed an
      // interleaving nobody had drawn yet.
      if (this.tombs[node]) this.buriedNow = true // (a record that is back has its name again)
      this.supersedeOverrides(doc, sheet, sheet.columns.map((c) => `${c.id}:${rid}`), stamp)
      if (!fresh && rleHas(sheet.rids, rid)) {
        // ALREADY HERE — and the winning insert has just given the row a NEW
        // key, so the row has to MOVE to match it. Recording the key and
        // leaving the row where it sat is what broke row order at six actors
        // (rig seed 116).
        //
        // The asymmetry is exact and invisible in the sync state, because the
        // key both replicas end up holding is the same one. A row deleted and
        // then resurrected by TWO actors gets two competing `rins`, and the
        // higher (lamport, actor) wins the key everywhere. But a replica that
        // received the loser FIRST already has the row in the document, so the
        // winner arrives down this branch and only updated `rpos`; a replica
        // that received the winner first placed the row by binary search at the
        // winning key and then discarded the loser at the "an older create"
        // gate. Same `rpos`, same births, same tombs — two different sequences.
        //
        // Worse than one row in the wrong place: `rids` is now no longer sorted
        // by (key, rid), and `rowIndexFor` is a BINARY SEARCH that assumes it
        // is. Every later insert on that replica lands somewhere arbitrary, so
        // one stale key spreads into a wholly different row order. That is why
        // it took six actors to see — it needs two concurrent resurrections of
        // one row plus a later insert to amplify.
        if (wasKey !== op.ord[i]) this.relocateRow(sheet, op.sh, rid)
        // …and its values, where nothing newer was written: a copy that hears of
        // the two inserts the other way round has them from this one.
        for (const col of Object.keys(op.vals ?? {})) {
          const r = this.reg(node, vKey(col)), cb = this.births[colNode(op.sh, col)]
          if ((r && regNewer(r, stamp)) || (cb && !regNewer(stamp, cb))) continue
          if (!room(sheet, col)) { // its column is not here: kept for it, as below
            const cur = this.stash[node]?.[vKey(col)]
            if (!cur || !regNewer(cur.r, stamp)) this.parkVal(node, col, this.inOp(op, col, i))
            continue
          }
          this.putVals(doc, sheet, col, [[rid, this.inOp(op, col, i)]])
        }
        continue
      }
      const vals: Record<string, Val> = Object.fromEntries(Object.keys(op.vals ?? {}).map((col) => [col, this.inOp(op, col, i)]))
      const named = new Set(Object.keys(vals))
      // Where a row insert and a column insert cross, the newer one owns the
      // cell. The column's payload is empty by construction, so "the column
      // wins" means the cell is left blank for its own cell op to fill.
      for (const col of named) {
        const cb = this.births[colNode(op.sh, col)]
        if (!cb || regNewer(stamp, cb)) continue
        if (cb[1] === this.actor || op.a === this.actor) { this.cameBack.add(node); this.again_(sheet, col, cb, [[rid, vals[col]]]) }
        delete vals[col]
        named.delete(col)
      }
      dbg(node, `rins@${op.l},${op.a} ord=${op.ord[i]} vals=${JSON.stringify(vals)}`)
      if (!fresh) applyPatch(doc, { op: 'insertRows', sheet: op.sh, rids: [rid], at: [this.rowIndexFor(sheet, op.sh, op.ord[i], rid)], values: Object.fromEntries(Object.entries(vals).map(([col, x]) => [col, [sheet.data[col] ? this.valShown(sheet, rid, col, x) : null]])) })
      else for (const [col, x] of Object.entries(vals)) if (sheet.data[col] && x.v !== null && x.v !== undefined) this.putVals(doc, sheet, col, [[rid, x]])
      this.replayStashRow(doc, sheet, op.sh, rid, stamp, named)
      // A value for a column whose insert has not arrived has nowhere to go —
      // applyPatch writes only into columns that exist — so park it against
      // this row's birth and let the column's arrival claim it. AFTER the
      // replay, which clears the stash it just consumed. Nulls are parked too:
      // the parked entry is also the RECORD that this row's insert claimed the
      // column, which is what tells the arriving column to stand down.
      for (const col of named) {
        if (sheet.data[col]) continue
        // NEVER clobber a parked entry that is NEWER than this insert. The
        // insert claims the column, but a write minted after it out-stamps the
        // claim, and the parked copy may be the only one left: on the author of
        // that write the value was applied straight to a live document and was
        // never pended anywhere, so overwriting it here deleted it outright,
        // while every replica that received the write while the column was
        // buried still had it queued on the column node and replayed it when
        // the column came back. Rig seed 163 (ACTORS=6, STEPS=250): five
        // replicas holding a number and its own author holding a blank.
        // parkColumn has always carried the equivalent rule.
        const cur = this.stash[node]?.[vKey(col)]
        if (cur && regNewer(cur.r, stamp)) continue
        this.parkVal(node, col, vals[col] ?? valOf(null, clone(stamp), {}))
      }
      this.drainPending(doc, node)
    }
  }

  /**
   * Drop the override halves a row's, or a column's, (re)birth out-stamps.
   *
   * The document-side twin of `applyOvr`'s birth gate, and it has to exist for
   * the same reason `resetColumnValues` exists beside the column-birth gate: an
   * assignment that only filters ops arriving later is not an assignment, it is
   * a race the delivery order decides.
   *
   * Per HALF, because the two registers are independent — a presentation half
   * written after the resurrection survives beside a content half written
   * before it, and that is the correct answer rather than a nicety. A half with
   * NO register at all is superseded too: its authority is nothing, and nothing
   * does not out-stamp a birth.
   */
  private supersedeOverrides(
    doc: DashDoc, sheet: TableSheet, which: readonly string[], birth: Reg,
  ): void {
    if (!sheet.cells) return
    const keys: string[] = []
    const vals: Array<CellOverride | null> = []
    for (const k of which) {
      if (!(k in sheet.cells)) continue
      const col = k.slice(0, k.indexOf(':')), node = rowNode(sheet.id, Number(k.slice(k.indexOf(':') + 1)))
      let mask = 0
      const rc = this.reg(node, oKey(col))
      const rp = this.reg(node, oPKey(col))
      if (!rc || !regNewer(rc, birth)) mask |= 1
      if (!rp || !regNewer(rp, birth)) mask |= 2
      if (!mask) continue
      const next = ovMerge(sheet.cells[k], null, mask)
      if (next === null && sheet.cells[k] === undefined) continue
      keys.push(k)
      vals.push(next)
    }
    if (!keys.length) return
    applyPatch(doc, { op: 'setOverrides', sheet: sheet.id, keys, v: vals, dropEmpty: true })
  }

  private applyRdel(doc: DashDoc, op: RdelOp, res: ApplyResult): void {
    const sheet = tableOf(doc, op.sh)
    if (!sheet && !this.dead(shNode(op.sh))) { this.pend(shNode(op.sh), op); return }
    const gone: number[] = []
    for (let i = 0; i < op.rids.length; i++) {
      const rid = op.rids[i]
      const node = rowNode(op.sh, rid)
      if (!this.tombs[node] || newer(op.l, op.a, this.tombs[node])) { this.tombs[node] = [op.l, op.a]; this.buriedNow = true }
      if (!this.dead(node)) continue
      if (sheet && rleHas(sheet.rids, rid)) {
        this.stashRow(sheet, op.sh, rid)
        gone.push(rid)
      }
      this.drainPending(doc, node)
    }
    if (gone.length) {
      this.takenIn(sheet!, 'row', (rid) => gone.includes(rid))
      dropRowOverrides(doc, sheet!, gone)
      applyPatch(doc, { op: 'deleteRows', sheet: op.sh, rids: gone })
    }
    res.changed = true
    res.structure = true
  }

  /**
   * Who currently owns a cell's value?
   *
   * A cell sits in the intersection of TWO whole-node assignments — the row's
   * insert payload and the COLUMN's insert payload — so the authority is
   * max(cell register, column birth, row birth). But an assignment only claims
   * the cells it actually NAMES: a row insert minted before a column existed
   * says nothing about that column, and must not blank it. `fromRow` is that
   * distinction — the caller knows whether the row's payload carried this
   * column, because it is holding the payload. Without this the answer depended on arrival order, both ways round:
   * a replica that got the column insert after a row's resurrection wrote the
   * row payload's blank over a number all its peers could see (seed 18), and a
   * replica that got a row insert before the column existed dropped the value
   * the row was carrying for it (seed 36). Neither is recoverable later, which
   * is why both are parked rather than resolved on the spot.
   */
  private cellAuth(sh: string, rid: number, key: string, fromRow = true): Reg | undefined {
    const r = this.reg(rowNode(sh, rid), key)
    if (!isVKey(key) || !fromRow) return r
    const b = this.births[rowNode(sh, rid)]
    return r && (!b || regNewer(r, b)) ? r : b
  }

  /**
   * Park a dying row's cell values so a later resurrection can lose to them.
   *
   * Registered cells (somebody typed in them) and cells owned by a column that
   * was created after the row — everything whose authority might out-stamp the
   * insert that brings the row back. Cells nobody has touched, in columns older
   * than the row, have no authority to record and cost nothing here: that is
   * what keeps the state O(edits) on a sheet with a million untouched rows.
   */
  private stashRow(sheet: TableSheet, sh: string, rid: number): void {
    const node = rowNode(sh, rid)
    const at = rleIndex(sheet.rids, rid)
    if (at < 0) return
    this.layOf(sheet, [rid], sheet.columns)
    const keys = new Set(Object.keys(this.regs[node] ?? {}))
    for (const c of this.rnamed[node] ?? []) keys.add(vKey(c))
    if (!keys.size) return
    const st = (this.stash[node] ??= {})
    for (const k of keys) {
      // `rnamed` again: the row's birth is only an authority over the columns
      // its insert carried. Parking a value under the row's stamp when the row
      // never claimed that column made the stamp unrecognisable at the next
      // resurrection, and the value was quietly dropped on that replica alone.
      const r = this.cellAuth(sh, rid, k, !isVKey(k) || this.rowNames(node, keyCol(k)))
      if (!r || this.notHere(node, k, r)) continue
      // (of a column that is deleted here: it waits with the column, `applyCell`)
      const c = keyCol(k), waits = sheet.columns.some((x) => x.id === c) ? undefined : this.pending[colNode(sh, c)]?.find((o): o is CellOp | OvrOp => (isVKey(k) ? o.op === 'cell' && o.rids.includes(rid) && cmpReg(stampAt(o, o.rids.indexOf(rid)), r) === 0 : o.l === r[0] && o.a === r[1] && o.op === 'ovr' && o.keys.includes(`${c}:${rid}`)))
      if (k in st && cmpReg(st[k].r, r) === 0) continue
      if (isVKey(k)) { const x = waits?.op === 'cell' ? this.inOp(waits, c, waits.rids.indexOf(rid)) : this.standing(sheet, c, at, rid); st[k] = { ...clone(x), r: clone(r) }; continue }
      const v = waits ? waits.v[(waits as OvrOp).keys.indexOf(`${c}:${rid}`)] : this.kept(node, k, sheet.cells?.[`${c}:${rid}`])
      {
        st[k] = v === undefined ? { r: clone(r) } : { v: clone(v), r: clone(r) }
      }
    }
  }

  /**
   * Replay parked values over a row that has just (re)appeared.
   *
   * `named` is the set of columns the insert's payload carried. For those, the
   * row is a competing assignment and only a NEWER authority may overwrite it.
   * For every other column the row makes no claim at all, so whatever the
   * column last said still stands and is restored unconditionally — otherwise
   * `applyPatch`'s blank for an uncarried column silently becomes the value.
   */
  private replayStashRow(doc: DashDoc, sheet: TableSheet, sh: string, rid: number, birth: Reg, named: Set<string>): void {
    const node = rowNode(sh, rid)
    const st = this.stash[node]
    if (!st) return
    const keep: Record<string, Parked> = {}
    for (const [k, ent] of Object.entries(st)) {
      const col = keyCol(k)
      // The column is not here — buried, or its insert has not landed yet.
      // Either way the value STAYS PARKED rather than being written (it would
      // go into a column that does not exist) or dropped (deadness is a
      // transient view; an undo that revives the column is exactly the case
      // where a peer still holds this value, and assignColumnData reclaims
      // parked entries when the column comes back).
      if (this.dead(colNode(sh, col)) || (isVKey(k) && !sheet.columns.some((c) => c.id === col))) { keep[k] = ent; continue }
      const claims = !isVKey(k) || named.has(col)
      const r = this.cellAuth(sh, rid, k, claims)
      // The authority the value is being weighed under.
      //
      // When the row's payload CLAIMS this column the two are competing
      // assignments and only a strictly newer one may survive the rebirth.
      //
      // When it does NOT claim it, the parked entry IS the last word for the
      // cell, and asking `cellAuth(…, fromRow:false)` for a verdict was the
      // seed-374/184 bug. `rnamed` records only the CURRENT birth's claim, so a
      // row resurrected TWICE — the first insert naming the column, the second
      // (from a peer who did not have the column yet) not naming it —
      // overwrites the record that the first insert ever claimed anything.
      // After that the parked entry's stamp is the older birth, `cellAuth`
      // returns the bare cell register (or undefined, when the value only ever
      // arrived in a row payload), the stale guard below sees two different
      // stamps and drops the value — while the author of the second
      // resurrection, which never held a parked copy because it never processed
      // the first insert, keeps the number it already had in the document. The
      // MINORITY replica was right: an insert that does not name a column makes
      // no claim on it, so nothing has superseded the parked value and it must
      // come back. Only something strictly NEWER than the parked stamp can
      // displace it.
      const auth = claims ? r : (r && regNewer(r, ent.r) ? r : ent.r)
      if (!auth) continue
      if (claims && !regNewer(auth, birth)) continue
      // THE COLUMN'S OWN BIRTH IS THE OTHER ASSIGNMENT, and it has to be
      // weighed here as well as in reconcileParked — this is where the two
      // readers of the stash disagreed.
      //
      // A cell sits under two whole-node assignments (cellAuth says so), yet
      // this replay only ever compared the parked authority against the ROW's
      // rebirth. So a value parked during the COLUMN's dead window was written
      // back the moment its row reappeared, no matter how much newer the
      // column's resurrection was. The asymmetry that follows is exact: the
      // replica that had the value in hand (parked at delete time, or stashed
      // because the write arrived while the row was dead) restored it, while
      // every replica that reached the column's rebirth through
      // resetColumnValues — which DOES apply the rule, `!regNewer(auth, birth)`
      // — correctly blanked it. Same registers, same births, same tombs on both
      // sides; one number more on one workbook. Rig seed 307 (ACTORS=5,
      // STEPS=300): a column removed and re-added by undo at lamport 23/24, a
      // value written to it at lamport 2 and parked, and the row carrying that
      // cell resurrected at lamport 8 by a peer's own undo. The [24] rebirth
      // supersedes both, and only the replay thought otherwise.
      //
      // reconcileParked has carried this rule from the start ("The column's own
      // birth beats anything parked before it"); it simply never got the chance
      // to apply it, because replayStashRow runs inside applyRins and has
      // already written the document by the time the batch reconciles.
      const cb = this.births[colNode(sh, col)]
      if (cb && !regNewer(auth, cb)) continue
      // stale guard: the parked value must belong to the CURRENT authority — a
      // newer write that landed elsewhere supersedes it
      if (cmpReg(ent.r, auth) !== 0) continue
      dbg(node, `stash-replay ${k} := ${JSON.stringify(ent.v)}`)
      if (isVKey(k)) {
        if (room(sheet, col)) this.putVals(doc, sheet, col, [[rid, ent as Val]])
      } else {
        // MERGED, not assigned: the entry is a whole override parked under ONE
        // of its two register keys, so it may only put back its own half. The
        // other half's entry (if its register also survived) replays beside it
        // in this same loop and puts back the other. Assigning the whole thing
        // would let a replayed presentation half resurrect a hand correction
        // whose own register had already been superseded.
        const okey = `${col}:${rid}`
        applyPatch(doc, {
          op: 'setOverrides', sheet: sh, keys: [okey],
          v: [ovMerge(sheet.cells?.[okey], 'v' in ent ? clone(this.inward(node, k, ent.v)) as CellOverride : null, oHalf(k))],
          dropEmpty: true,
        })
      }
    }
    if (Object.keys(keep).length) this.stash[node] = keep
    else delete this.stash[node]
  }

  /**
   * A column insert assigns the whole column: it blanks the values and keeps
   * only the cells that out-stamp it — a `set` register, or the birth of a row
   * created after the column and carrying it. The blanked cells are filled by
   * the cell op that accompanies the insert.
   *
   * Runs on BOTH paths, including the one where the column is still present.
   * A replica that received the resurrect before the delete never removes
   * anything, and if the rebirth left its values alone it would keep numbers
   * every replica that processed the delete has lost.
   *
   * O(edits) to find the survivors, O(rows) to rebuild the array — which is
   * what the store's own addColumn costs anyway.
   */
  private resetColumnValues(doc: DashDoc, sheet: TableSheet, col: string, birth: Reg, enc: 'raw' | 'dict' | undefined): void {
    const key = vKey(col)
    const prefix = rowNode(sheet.id, 0).slice(0, -1) // `r␟<sheet>␟`
    const keeps: Array<[number, Val]> = []
    for (const node of new Set([...Object.keys(this.births), ...Object.keys(this.regs).filter((n) => key in this.regs[n])])) {
      if (!node.startsWith(prefix)) continue
      const rid = Number(nodeTail(node))
      const at = rleIndex(sheet.rids, rid)
      if (at < 0) continue
      const r = this.reg(node, key)
      const b = this.rowNames(node, col) ? this.births[node] : undefined
      const auth = r && (!b || regNewer(r, b)) ? r : b
      const ent = this.stash[node]?.[key]
      if (!auth) continue
      if (!regNewer(auth, birth)) { const o = this.ageOf(node, key); if (o) this.passed_(sheet.id, rid, col, ent && cmpReg(ent.r, auth) === 0 ? ent as Val : this.stoodThere(sheet, col, at, rid, auth), o); continue }
      // what is parked under that very write (it may not be in the document yet), or the document if the column is here
      const x = ent && cmpReg(ent.r, auth) === 0 ? ent as Val : this.stoodThere(sheet, col, at, rid, auth)
      if (ent) {
        delete this.stash[node][key]
        if (!Object.keys(this.stash[node]).length) delete this.stash[node]
      }
      if (x.v !== null && x.v !== undefined) keeps.push([rid, x])
    }
    const n = rleCount(sheet.rids)
    if (enc === undefined && !keeps.length) delete sheet.data[col] // a formula column stores nothing
    else if (enc === 'dict') sheet.data[col] = { enc: 'dict', dict: [], idx: new Array(n).fill(null) }
    else sheet.data[col] = { enc: 'raw', v: new Array(n).fill(null) }
    if (!sheet.data[col]) return
    this.putVals(doc, sheet, col, keeps)
  }

  /**
   * Park what a column removal destroys, so a resurrection can weigh it.
   *
   * Cell values live in the document, not here, so once the column is gone the
   * only replicas that can still produce them are the ones that kept a copy. A
   * replica that had the write PENDING (the column was already buried when it
   * arrived) replays it after the rebirth; this is the same guarantee for the
   * replica that had already applied it. With only one of the two halves, the
   * same cell came back filled on one side and empty on the other.
   */
  /**
   * WHAT NOBODY EVER WROTE, in a row or a column that was deleted while this window was open: it was in the file, so no edit has it, and nothing waits for it (`stash`).
   * One deletes the row and another the column, each takes theirs back, and neither step knows the cell where the two cross. So it is said,
   * as old as the file, by whoever puts the second one back, or by who put the first one back, once both are there (`layThere`, `layBack`).
   */
  private lay = new Map<string, { rows: Map<number, Map<string, Val>>; cols: Map<string, Map<number, Val>> }>()
  private layOf(t: TableSheet, rids: readonly number[], cols: readonly Column[]): void {
    let of = this.lay.get(t.id); if (!of) this.lay.set(t.id, of = { rows: new Map(), cols: new Map() })
    const byRow = rids.length === 1
    if (byRow && of.rows.size > 20000) return // (so many at once: the steps themselves know them)
    for (const c of cols) {
      const d = t.data[c.id]; if (!d || d.enc === 'pack' || c.formula) continue
      const k = vKey(c.id), at = rids.length === 1 ? [rleIndex(t.rids, rids[0])] : null
      for (let j = 0; j < rids.length; j++) {
        const rid = rids[j], i = at ? at[j] : j, n = rowNode(t.id, rid)
        if (this.cellAuth(t.id, rid, k, this.rowNames(n, c.id))) continue
        const x = this.standing(t, c.id, i, rid); if (x.v === null || x.v === undefined) continue
        const l = byRow ? of.rows.get(rid) ?? new Map<string, Val>() : undefined
        if (l) { l.set(c.id, clone(x)); of.rows.set(rid, l) } else { const m = of.cols.get(c.id) ?? new Map<number, Val>(); m.set(rid, clone(x)); of.cols.set(c.id, m) }
      }
    }
  }
  private layAt(sh: string, rid: number, c: string): Val | undefined { const of = this.lay.get(sh), n = rowNode(sh, rid); return !of || this.reg(n, vKey(c)) || this.rowNames(n, c) ? undefined : of.rows.get(rid)?.get(c) ?? of.cols.get(c)?.get(rid) }
  /** …by cell, while the other of the two is still away. It is said only when both are there again: a deleted column or row is nobody's business until somebody puts it back. */
  private owed = new Map<string, { sh: string; rid: number; c: string }>()
  /** …or what this window has put back with a row, as old as the file, and a column that comes back without it has covered: whoever put that back had not heard of the row. */
  private given_(sh: string, rid: number, c: string, x: Val): void { if (this.gaveBack.size > 20_000) return; this.gaveBack.set(`${rowNode(sh, rid)} ${c}`, { sh, rid, c, x: clone(x) }) }
  /** …and in two states that come together, on either side */
  private overlooked(rdoc: DashDoc, rstate: SyncStateJSON): void {
    const over = (n: string, k: string, r: Reg, o: Reg, doc: DashDoc, b: Reg | undefined, theirs: boolean): void => {
      if (o[0] > 0 || o[1] !== '' || n[0] !== 'r' || !isVKey(k) || !b || !regNewer(b, r)) return
      const sh = nodeSheet(n), rid = Number(nodeTail(n)), c = keyCol(k), t = tableOf(doc, sh), i = t?.data[c] ? rleIndex(t.rids, rid) : -1; if (!t || i < 0) return
      const x = theirs ? this.theirs_(rstate, t, c, i, rid) : this.standing(t, c, i, rid); if (cmpReg(x.r, r) === 0 && !b[1].startsWith('000')) this.passed_(sh, rid, c, x, o)
    }
    const col = (n: string, k: string): string => colNode(nodeSheet(n), keyCol(k))
    if (Object.keys(this.births).some((n) => n[0] === 'c')) this.eachAge(rstate.ages, rstate.regs, (n, k, r, o) => over(n, k, r, o, rdoc, isVKey(k) ? this.births[col(n, k)] : undefined, true))
    if (Object.keys(rstate.births ?? {}).some((n) => n[0] === 'c')) for (const [at, { r, o }] of this.aged) { const j = at.indexOf(' '), n = at.slice(0, j), k = at.slice(j + 1); if (isVKey(k)) over(n, k, r, o, this.doc, rstate.births?.[col(n, k)], false) }
  }
  /** (whoever hears of both looks after it: the person of the row may be gone. A version that was put back says itself what is in the column) */
  private passed_(sh: string, rid: number, c: string, x: Val, age: Reg): void { if (age[0] <= 0 && age[1] === '' && x.v !== null && x.v !== undefined && !this.births[colNode(sh, c)]?.[1].startsWith('000')) this.given_(sh, rid, c, x) }
  /** the edit that a column was put in with, where it came as one: its values are in the next of that person's, and until that is here nobody knows what is in it */
  private insertAt = new Map<string, [string, number]>()
  private gaveBack = new Map<string, { sh: string; rid: number; c: string; x: Val }>()
  /** (`rids`: rows that this person puts back, whose columns are away; else the column `col`, whose rows are) */
  private layThere(doc: DashDoc, sh: string, rids: readonly number[] | null, col: string | null): void {
    const of = this.lay.get(sh), t = tableOf(doc, sh); if (!of || !t) return
    const owe = (rid: number, c: string): void => { this.owed.set(`${rowNode(sh, rid)} ${c}`, { sh, rid, c }) }
    if (rids) { const gone = (c: string): boolean => !t.columns.some((x) => x.id === c)
      for (const rid of rids) { for (const c of of.rows.get(rid)?.keys() ?? []) if (gone(c)) owe(rid, c); for (const [c, m] of of.cols) if (m.has(rid) && gone(c)) owe(rid, c) } }
    else if (col) { const here = new Set(rleExpand(this.rids[sh] ?? []))
      for (const [rid, m] of of.rows) if (!here.has(rid) && m.has(col)) owe(rid, col)
      for (const rid of of.cols.get(col)?.keys() ?? []) if (!here.has(rid)) owe(rid, col) }
  }
  private revive(doc: DashDoc): Op[] {
    const out: Op[] = [], due: Array<{ sh: string; rid: number; c: string; x: Val; r: Reg; age: Reg }> = []
    for (const [k, e] of this.revived) {
      const n = rowNode(e.sh, e.rid), r = this.reg(n, vKey(e.c)), age = this.ageOf(n, vKey(e.c)); if (!r || !age || cmpReg(age, e.r) !== 0) continue
      const t = tableOf(doc, e.sh), i = t?.data[e.c] ? rleIndex(t.rids, e.rid) : -1; if (!t || i < 0) continue
      this.revived.delete(k); if ((readCell(t.data[e.c], i) ?? null) === null && !this.beneath_(e.sh, e.rid, e.c)?.v) due.push({ ...e, r, age })
    }
    if (!due.length) return out
    return this.whole(doc, () => {
      const res: ApplyResult = { changed: false, structure: false }
      for (const e of due) { const o = { ...cellOps({ a: this.actor, s: 0, l: 0, sh: e.sh }, e.c, [[e.rid, e.x]])[0], on: [[1, ...e.r]], from: [[1, ...e.age]], re: 1, ...this.stamp() } as unknown as Op; this.applyEffect(doc, clone(o), res); out.push(o) }
      this.finish(doc)
      return out
    })
  }
  /** Somebody else has put the other of the two back, and did not know the value. */
  private layBack(doc: DashDoc): Op[] {
    if (!this.owed.size && !this.gaveBack.size) return []
    const by = new Map<string, { sh: string; c: string; l: Array<[number, Val]> }>()
    for (const [k, { sh, rid, c, x }] of this.gaveBack) {
      const n = rowNode(sh, rid), r = this.reg(n, vKey(c)); if (!r || cmpReg(r, x.r) !== 0) { this.gaveBack.delete(k); continue } // (written over)
      const b = this.births[colNode(sh, c)]; if (!b || !regNewer(b, r)) continue
      const at = this.insertAt.get(colNode(sh, c)); if (at && at[0] === b[1] && (this.vv[at[0]] ?? 0) <= at[1]) continue
      const t = tableOf(doc, sh), i = t?.columns.some((y) => y.id === c) && t.data[c] ? rleIndex(t.rids, rid) : -1; if (!t || i < 0) continue
      this.gaveBack.delete(k); if ((readCell(t.data[c], i) ?? null) !== null) continue
      const e = by.get(`${sh} ${c}`) ?? { sh, c, l: [] }; e.l.push([rid, x]); by.set(`${sh} ${c}`, e)
    }
    for (const [k, { sh, rid, c }] of this.owed) {
      const t = tableOf(doc, sh), i = t?.columns.some((x) => x.id === c) && t.data[c] ? rleIndex(t.rids, rid) : -1; if (!t || i < 0) continue
      this.owed.delete(k)
      const x = this.layAt(sh, rid, c); if (!x || (readCell(t.data[c], i) ?? null) !== null || this.beneath_(sh, rid, c)) continue
      const e = by.get(`${sh} ${c}`) ?? { sh, c, l: [] }; e.l.push([rid, x]); by.set(`${sh} ${c}`, e)
    }
    if (!by.size) return []
    return this.whole(doc, () => {
      const out: Op[] = [], res: ApplyResult = { changed: false, structure: false }
      for (const { sh, c, l } of by.values()) { const o = { ...cellOps({ a: this.actor, s: 0, l: 0, sh }, c, l)[0], from: runsOf(l.map((): Reg => [0, ''])), re: 1, ...this.stamp() } as Op; this.applyEffect(doc, clone(o), res); out.push(o) }
      this.finish(doc)
      return out
    })
  }
  private parkColumn(sheet: TableSheet, col: string): void {
    { const c = sheet.columns.find((x) => x.id === col); if (c) this.layOf(sheet, rleExpand(sheet.rids), [c]) }
    const key = vKey(col)
    const ok = oKey(col)
    const okp = oPKey(col)
    const prefix = rowNode(sheet.id, 0).slice(0, -1) // `r␟<sheet>␟`
    const park = (node: string, k: string, v: unknown, r: Reg | undefined) => {
      if (!r || this.notHere(node, k, r)) return
      const st = (this.stash[node] ??= {})
      // Never clobber an entry that already holds this authority: it is the
      // one with the value, and ours may be the blank it is waiting to fill.
      if (!(k in st) || cmpReg(st[k].r, r) !== 0) st[k] = { v: clone(v), r: clone(r) }
    }
    for (const node of new Set([...Object.keys(this.births), ...Object.keys(this.regs).filter((n) => key in this.regs[n])])) {
      if (!node.startsWith(prefix)) continue
      const rid = Number(nodeTail(node))
      const at = rleIndex(sheet.rids, rid)
      if (at < 0) continue
      { const r = this.cellAuth(sheet.id, rid, key, this.rowNames(node, col)), cur = this.stash[node]?.[key]; if (r && !this.notHere(node, key, r) && !(cur && cmpReg(cur.r, r) === 0)) this.parkVal(node, col, { ...this.standing(sheet, col, at, rid), r }) }
    }
    for (const k of Object.keys(sheet.cells ?? {})) {
      if (k.slice(0, k.indexOf(':')) !== col) continue
      const rid = Number(k.slice(k.indexOf(':') + 1))
      const node = rowNode(sheet.id, rid)
      // BOTH HALVES, each under its own register's authority. Parking the whole
      // override under both keys is right rather than wasteful: the replay
      // merges by half (`ovMerge`), so each entry contributes only its own
      // side, and a content half that outlived its presentation half — or the
      // reverse — comes back exactly as far as its register earned.
      park(node, ok, this.kept(node, ok, sheet.cells![k]), this.reg(node, ok))
      park(node, okp, this.kept(node, okp, sheet.cells![k]), this.reg(node, okp))
    }
  }

  private killColumn(doc: DashDoc, sheet: TableSheet, col: string): void {
    dbg(colNode(sheet.id, col), `killColumn`)
    this.parkColumn(sheet, col)
    const keys = Object.keys(sheet.cells ?? {}).filter((k) => k.slice(0, k.indexOf(':')) === col)
    if (keys.length) applyPatch(doc, { op: 'setOverrides', sheet: sheet.id, keys, v: keys.map(() => null), dropEmpty: true })
    applyPatch(doc, { op: 'removeColumn', sheet: sheet.id, col })
  }

  // --- sheets and columns ---------------------------------------------------

  private applyIns(doc: DashDoc, op: InsOp, res: ApplyResult): void {
    const stamp: Reg = [op.l, op.a]
    const node = op.n
    const isSheet = node[0] === 's'
    let known = (): void => {}
    // Resolve the host sheet BEFORE stamping the birth. Stamping first and
    // pending afterwards looks harmless and is not: the drained op then finds
    // its own birth already recorded, fails the "an older create" gate, and
    // returns — the column silently never appears.
    let host: TableSheet | undefined
    let superseded = false
    if (!isSheet) {
      const sheetId = nodeSheet(node)
      host = tableOf(doc, sheetId)
      if (!host) { this.pend(shNode(sheetId), op); return }
      // Re-inserting a sheet assigns it whole (§6.3): a column added before that,
      // which the re-insert does not have, is not in it for anybody.
      const sb = this.births[shNode(sheetId)]
      superseded = !!sb && !newer(op.l, op.a, sb)
    }
    const birth = this.births[node]
    // an older create — or this very one, parked when its sheet was deleted
    if (birth && !newer(op.l, op.a, birth) && !(cmpReg(stamp, birth) === 0 && !isSheet && !host?.columns.some((c) => c.id === nodeTail(node)))) return
    const raw = op.node as Sheet
    if (isSheet) {
      // (it is read as what it will be)
      const t = this.tombs[node]
      // (somebody has renamed it since: its formulas are read by the name it will have)
      const since = this.reg(node, 'name'), had = doc.sheets.find((s) => s.id === raw.id), called = since && regNewer(since, stamp) ? this.stash[node]?.name?.v ?? (had && this.called(had)) : undefined
      // (and so are its columns: some may have been renamed since, or deleted)
      const later = (c: Column): Column => { const k = colNode(raw.id, c.id), r = this.reg(k, 'name'), v = r && regNewer(r, stamp) ? this.stash[k]?.name?.v ?? (had?.kind === 'table' ? had.columns.find((x) => x.id === c.id)?.name : undefined) : undefined; return typeof v === 'string' ? { ...c, name: v } : c }
      this.coming = [{ ...tableIn(raw), ...(raw.kind === 'table' ? { columns: raw.columns.filter((c) => { const k = colNode(raw.id, c.id), t = this.tombs[k]; return !(t && regNewer(t, stamp) && this.dead(k)) }).map(later) } : {}), id: raw.id, name: typeof called === 'string' ? called : raw.name, kind: raw.kind, put: !t || newer(op.l, op.a, t), r: typeof called === 'string' ? since! : stamp }]
      const e = this.sheetIn(raw, stamp)
      this.coming = []
      op = { ...op, node: e.sheet }
      known = e.known
      keyComments(op.node)
    }
    if (isSheet) this.version(nodeSheet(node))
    this.births[node] = stamp
    if (node[0] === 'c') this.anew_(node, tableOf(doc, nodeSheet(node))?.columns.find((c) => c.id === nodeTail(node)), op.node as Column)
    if (!this.pos[node] || regNewer(stamp, this.pos[node].r)) {
      this.pos[node] = { p: isSheet ? DOC_NODE : shNode(nodeSheet(node)), o: op.ord, r: stamp }
    }
    res.changed = true
    res.structure = true
    if (isSheet) {
      // Derived from the payload, so every replica computes the same thing —
      // and must, even when the sheet is already dead here. A replica that
      // learned of the death first would otherwise be missing order keys its
      // peers hold, and the two sync states would never match again.
      const seed = op.node as Sheet
      this.bear(seed, stamp)
      if (seed.kind === 'table') this.base[seed.id] ??= clone(seed.rids)
      this.seedColumnPos(seed)
    }
    if (this.dead(node) || superseded) { this.drainPending(doc, node); return }
    if (isSheet) {
      const src = op.node as Sheet
      // A newer insert over a LIVE copy is a delete-then-insert. Two people
      // undoing their own concurrent deletes of one sheet each hold their own
      // re-insert, and the winner's payload must replace the loser's CONTENT,
      // not only its properties — assignNode skips the structural fields
      // (SHEET_STRUCTURAL), so the loser kept its own cells. Parking first
      // keeps every write newer than the winning re-insert (stashMembers,
      // stashNode, since), and the replays below put exactly those back.
      const at = doc.sheets.findIndex((s) => s.id === src.id)
      if (at < 0 && this.tombs[node]) this.thin.add(src.id)
      // (every value written since then, and what of the payload is in lines that are deleted here)
      const later = at >= 0 && doc.sheets[at].kind === 'canvas' ? this.since(doc.sheets[at] as CanvasSheet, stamp) : []
      for (const k of Object.keys(this.stash[node] ?? {})) if (isCvKey(k)) delete this.stash[node][k]
      if (src.kind !== 'canvas') this.wait(node, later)
      if (at >= 0) {
        if (doc.sheets[at].kind === 'table' && src.kind === 'canvas') this.takenIn(doc.sheets[at] as TableSheet, 'range', () => true, src, op.hv)
        this.stashNode(doc.sheets[at] as unknown as Record<string, unknown>, node)
        this.stashMembers(doc.sheets[at])
        doc.sheets.splice(at, 1)
        delete this.rids[src.id]
      }
      delete this.want[src.id]
      doc.sheets.push(clone(src))
      // (its columns as they are by now, before any formula says them)
      if (src.kind === 'table') { const t = doc.sheets[doc.sheets.length - 1] as TableSheet; this.nameColumns(t); this.pruneDead(doc, t) }
      known()
      this.replayStash(doc.sheets[doc.sheets.length - 1] as unknown as Record<string, unknown>, node, stamp) // (its name too, before any formula says it)
      const b = this.placing(doc, src.id)
      for (const [k, v] of valuesIn(raw)) if (this.at(b, k) === null) this.place(b, k, v, stamp, 'lost')
      if (b.sheet) for (const [k, v, r] of later) this.place(b, k, v, r, 'moved')
      this.write(doc, b, res)
      for (const ax of ['row', 'col'] as const) this.rehide(doc, src.id, ax) // hidden or shown since, by somebody who had it
      const landed = doc.sheets.find((s) => s.id === src.id)
      if (landed && landed.kind === 'table') {
        // A payload can carry columns and rows that somebody else has already
        // buried. Adopting them wholesale would resurrect the dead on whichever
        // replica happened to receive the sheet last.
        this.pruneDead(doc, landed)
        // A row or column inserted again since then is that later insert's, which
        // is parked and lands below; this payload's version of it is gone.
        const again = (n: string): boolean => { const b = this.births[n]; return !!b && regNewer(b, stamp) }
        const rows = rleExpand(landed.rids).filter((rid) => again(rowNode(src.id, rid)))
        if (rows.length) applyPatch(doc, { op: 'deleteRows', sheet: src.id, rids: rows })
        for (const c of landed.columns.slice()) if (again(colNode(src.id, c.id))) applyPatch(doc, { op: 'removeColumn', sheet: src.id, col: c.id })
        this.replayColumnStash(landed)
        permuteRows(landed, this.byKey(src.id, rleExpand(landed.rids))) // keys it was not yet told of
        this.rids[src.id] = clone(landed.rids)
      }
      this.drainSheet(doc, src.id)
    } else {
      const sheet = host!
      const src = typeof (op.node as Column).formula === 'string' ? { ...op.node, formula: this.inward(node, 'formula', (op.node as Column).formula) } as Column : op.node as Column
      const existing = sheet.columns.find((c) => c.id === src.id)
      if (op.hv) this.handBack(sheet, src, stamp, op.hv)
      if (existing) {
        if (op.hv && !op.re && !this.gave.has(node)) this.takenIn(sheet, 'type', (_, c) => c === src.id, undefined, op.hv) // (else it is all put back)
        this.assignNode(existing as unknown as Record<string, unknown>, src as unknown as Record<string, unknown>, node, stamp, ['id'])
      } else {
        applyPatch(doc, { op: 'addColumn', sheet: sheet.id, column: clone(src) })
        this.replayStash(sheet.columns[sheet.columns.length - 1] as unknown as Record<string, unknown>, node, stamp)
      }
      // BOTH paths reset the values, including the one where the column is
      // already here. A replica that received the resurrect before the delete
      // never removes anything, and if the rebirth left its values alone it
      // would keep numbers that every replica which processed the delete has
      // lost. Same event, same effect, whatever order it arrives in.
      this.insertAt.set(colNode(sheet.id, src.id), [op.a, op.s])
      this.resetColumnValues(doc, sheet, src.id, stamp, op.enc)
      this.supersedeOverrides(doc, sheet, Object.keys(sheet.cells ?? {}).filter((k) => k.slice(0, k.indexOf(':')) === src.id), stamp)
      dbg(node, `cins@${op.l},${op.a} ${src.id}`)
    }
    this.drainPending(doc, node)
  }

  /** where a register's cell or size is now */
  private at(b: Placing, key: string): string | null { return key[0] === 'w' || key[0] === 'h' ? b.cx.sizeAt(b.sh, key[0] + cvAddr(key)) : b.cx.addr(b.sh, cvAddr(key)) }
  /** What was written on a spreadsheet that is something else now: it may be one again, by an edit
   *  from before this was written that has not arrived. */
  private wait(node: string, l: Array<[string, unknown, Reg]>): void {
    for (const [k, v, [at, a]] of l) {
      const o = { a, s: 0, l: at, sh: nodeSheet(node), v: [v ?? null] }
      delete this.regs[node][k] // (it is as if it had not been heard yet)
      this.pend(node, (k[0] === 'g' || k[0] === 'p' ? { ...o, op: 'cvc', keys: [cvAddr(k)], m: [k[0] === 'g' ? 1 : 2] } : { ...o, op: 'cvz', keys: [k[0] + cvAddr(k)] }) as Op)
    }
  }
  /** everything written on a sheet later than `r`, with its stamp */
  private since(sheet: CanvasSheet, r: Reg): Array<[string, unknown, Reg]> {
    const n = shNode(sheet.id), b = this.placing(this.doc, sheet.id)
    return Object.entries(this.regs[n] ?? {}).flatMap(([k, at]): Array<[string, unknown, Reg]> => {
      if (!isCvKey(k) || !regNewer(at, r)) return []
      const a = this.at(b, k), size = k[0] === 'w' ? sheet.cols : k[0] === 'h' ? sheet.rows : null
      return [[k, clone(a === null ? this.parked(n, k)?.v : size ? size[a.slice(1)] : k[0] === 'w' || k[0] === 'h' ? undefined : this.kept(n, k, sheet.cells[a])) ?? null, clone(at)]]
    })
  }

  private nameColumns(sheet: TableSheet): void {
    const sb = this.births[shNode(sheet.id)]
    if (sb) for (const c of sheet.columns) {
      const node = colNode(sheet.id, c.id), b = this.births[node], e = this.stash[node]?.name, r = this.reg(node, 'name')
      if (e && r && typeof e.v === 'string' && cmpReg(e.r, r) === 0 && regNewer(r, b && regNewer(b, sb) ? b : sb)) c.name = e.v
    }
  }
  /** column properties set since, by somebody who had the sheet when it was deleted */
  private replayColumnStash(sheet: TableSheet): void {
    const sb = this.births[shNode(sheet.id)]
    if (!sb) return
    this.nameColumns(sheet) // (first: a formula says them)
    for (const c of sheet.columns) {
      const node = colNode(sheet.id, c.id), b = this.births[node]
      this.replayStash(c as unknown as Record<string, unknown>, node, b && regNewer(b, sb) ? b : sb)
    }
  }

  /** drop members of a freshly-adopted sheet that are dead under our liveness */
  private pruneDead(doc: DashDoc, sheet: TableSheet): void {
    for (let i = sheet.columns.length - 1; i >= 0; i--) {
      if (!this.dead(colNode(sheet.id, sheet.columns[i].id))) continue
      this.killColumn(doc, sheet, sheet.columns[i].id)
    }
    const dead = rleExpand(sheet.rids).filter((rid) => this.dead(rowNode(sheet.id, rid)))
    if (dead.length) {
      dropRowOverrides(doc, sheet, dead)
      applyPatch(doc, { op: 'deleteRows', sheet: sheet.id, rids: dead })
    }
  }

  private applyDel(doc: DashDoc, op: DelOp, res: ApplyResult): void {
    const node = op.n
    if (!this.tombs[node] || newer(op.l, op.a, this.tombs[node])) { this.tombs[node] = [op.l, op.a]; this.buriedNow = true }
    // (a sheet is put away at the end of this (`whole`), and nothing is taken out of it)
    if (this.dead(node)) {
      {
        const sheetId = nodeSheet(node)
        const sheet = tableOf(doc, sheetId)
        const colId = nodeTail(node)
        const col = sheet?.columns.find((c) => c.id === colId)
        if (sheet && col) {
          this.takenIn(sheet, 'col', (_, c) => c === colId)
          this.stashNode(col as unknown as Record<string, unknown>, node)
          this.killColumn(doc, sheet, colId)
        }
      }
    }
    this.drainPending(doc, node)
    res.changed = true
    res.structure = true
  }

  private applyUnd(doc: DashDoc, op: UndOp, res: ApplyResult): void {
    // (nobody has it here: a file that left it out. It comes with a snapshot.)
    const here = doc.sheets.some((s) => s.id === nodeSheet(op.n))
    if (!here && !this.pending[op.n]?.some((o) => o.op === 'und' && o.a === op.a && o.s === op.s)) this.pend(op.n, op)
    if (older(op.l, op.a, this.backs[op.n])) return
    this.backs[op.n] = [op.l, op.a]
    this.buriedNow = true // (its records have names again, also before it is here)
    if (!here) return
    res.changed = res.structure = true
  }

  private applyOrd(_doc: DashDoc, op: OrdOp, res: ApplyResult): void {
    const cur = this.pos[op.n]
    if (cur && !newer(op.l, op.a, cur.r)) return
    const parent = op.n[0] === 's' ? DOC_NODE : shNode(nodeSheet(op.n))
    this.pos[op.n] = { p: parent, o: op.ord, r: [op.l, op.a] }
    // a move never resurrects, and rematerialize (run once per apply batch)
    // is what turns the pos registers back into array order
    if (this.dead(op.n)) return
    res.changed = true
    res.structure = true
  }

  /**
   * Whole-node assignment from an insert payload: every property whose register
   * is OLDER than the (re)birth takes the payload's value; properties with
   * newer registers keep the set-winner. Runs identically on every replica —
   * including ones where the node never died — which is what makes
   * resurrection convergent.
   */
  private assignNode(node: Record<string, unknown>, payload: Record<string, unknown>, id: string, birth: Reg, skip: readonly string[]): void {
    for (const k of new Set([...Object.keys(node), ...Object.keys(payload)])) {
      if (skip.includes(k)) continue
      const r = this.reg(id, k)
      if (r && regNewer(r, birth)) continue // a newer set beats the assignment
      this.putKey(id, node, k, payload[k] === undefined ? undefined : clone(payload[k]))
    }
    this.replayStash(node, id, birth)
  }

  /** park a to-be-removed node's registered property values (see replayStash) */
  private stashNode(node: Record<string, unknown>, id: string): void {
    const keys = this.regs[id]
    if (!keys) return
    const st = (this.stash[id] ??= {})
    for (const [k, r] of Object.entries(keys)) {
      // Spreadsheet cells are not node PROPERTIES: `node['g␟B7']` is not where
      // the value lives, and replayStash would write that key onto the sheet
      // object as junk. `since` and `place` take care of them.
      if (isCvKey(k)) continue
      if (!(k in st) || cmpReg(st[k].r, r) !== 0) {
        const v = k === 'name' && id[0] === 's' ? this.called(node as unknown as Sheet) : node[k] === undefined ? this.lost[id]?.[k] : this.kept(id, k, node[k]) // (nothing left of it, for now)
        st[k] = v === undefined ? { r: clone(r) } : { v: clone(v), r: clone(r) }
      }
    }
  }

  /** A dataset of theirs that is a spreadsheet here by now, and may be a dataset again: the rows and columns put in on
   *  it wait, as they do when they are heard as edits. */
  private waitTable(s: TableSheet, from: SyncStateJSON): void {
    const n = shNode(s.id)
    for (const c of s.columns) {
      const node = colNode(s.id, c.id), b = from.births?.[node], pos = from.pos?.[node], enc = s.data[c.id]?.enc
      if (b && pos && cmpReg(this.births[node] ?? [0, ''], b) <= 0) this.pend(n, { a: b[1], s: 0, l: b[0], op: 'ins', n: node, ord: pos.o, node: clone(c), ...(enc ? { enc: enc === 'dict' ? 'dict' : 'raw' } : {}) })
    }
    // (those of one edit together, as it had them)
    const by = new Map<string, RinsOp>()
    rleExpand(s.rids).forEach((rid, at) => {
      const node = rowNode(s.id, rid), b = from.births?.[node], ord = from.rpos?.[node]
      if (!b || ord === undefined || cmpReg(this.births[node] ?? [0, ''], b) > 0) return
      const cols = (from.rnamed?.[node] ?? []).filter((c) => s.data[c]), x = cols.map((c) => this.theirs_(from, s, c, at, rid)), k = JSON.stringify([b, cols, x.map((y) => [y.in, y.as])])
      const o = by.get(k) ?? by.set(k, { a: b[1], s: 0, l: b[0], op: 'rins', sh: s.id, rids: [], ord: [], ...rowOf(Object.fromEntries(cols.map((c, i) => [c, x[i]]))), ...(cols.length ? { vals: Object.fromEntries(cols.map((c) => [c, []])) } : {}) } as RinsOp).get(k)!
      o.rids.push(rid)
      o.ord.push(ord)
      cols.forEach((c, i) => o.vals![c].push(clone(x[i].v ?? null)))
    })
    for (const o of by.values()) this.pend(n, o)
  }

  /**
   * Park what a sheet that is about to be REPLACED holds that is newer than the version coming
   * in: comments, and a dataset's rows, columns and cells. (A spreadsheet's cells: `since`.)
   * O(registers in the sheet).
   */
  private stashMembers(sheet: Sheet): void {
    const n = shNode(sheet.id)
    const sb = this.births[n]
    const fresh = (r: Reg | undefined): r is Reg => !!r && (!sb || regNewer(r, sb))
    // what was said on it since, as the parts that said it (applyCm replays them)
    const here = { sheets: [sheet] } as unknown as DashDoc
    for (const [node, keys] of Object.entries(this.regs)) {
      if (!isCmNode(node) || nodeSheet(node) !== sheet.id) continue
      for (const [k, r] of Object.entries(keys)) {
        if (!fresh(trueReg(r))) continue
        const got = remotePart(here, this.stash, node, k, r)
        if (got.found) this.pend(n, { a: r[1], s: 0, l: r[0], op: 'set', n: node, k, ...(got.v === undefined ? {} : { v: clone(got.v) }) } as SetOp)
      }
    }
    if (sheet.kind !== 'table') return
    const prefix = rowNode(sheet.id, 0).slice(0, -1)
    // the rows and columns added since, as the inserts that made them
    for (const c of sheet.columns) {
      const node = colNode(sheet.id, c.id), b = this.births[node], pos = this.pos[node]
      this.stashNode(c as unknown as Record<string, unknown>, node)
      if (!fresh(b) || !pos) continue
      const enc = sheet.data[c.id]?.enc
      this.pend(n, { a: b[1], s: 0, l: b[0], op: 'ins', n: node, ord: pos.o, node: clone(c), ...(enc ? { enc: enc === 'dict' ? 'dict' : 'raw' } : {}) })
    }
    rleExpand(sheet.rids).forEach((rid, at) => {
      const node = rowNode(sheet.id, rid), b = this.births[node], ord = this.rpos[node]
      if (!fresh(b) || ord === undefined) return
      const vals = Object.fromEntries((this.rnamed[node] ?? []).map((c) => [c, sheet.data[c] ? this.standing(sheet, c, at, rid) : this.stash[node]?.[vKey(c)] as Val | undefined]))
      this.pend(n, { a: b[1], s: 0, l: b[0], op: 'rins', sh: sheet.id, rids: [rid], ord: [ord], ...rowOf(vals) })
    })
    for (const node of Object.keys(this.regs)) {
      if (!node.startsWith(prefix)) continue
      if (!Object.values(this.regs[node]).some((r) => fresh(r))) continue
      this.stashRow(sheet, sheet.id, Number(nodeTail(node)))
      const st = this.stash[node]
      if (!st) continue
      for (const k of Object.keys(st)) if (!fresh(st[k].r)) delete st[k]
      if (!Object.keys(st).length) delete this.stash[node]
    }
  }

  /** Whose word a spreadsheet's cell is: its register, or, when the sheet has been put in
   *  again since, that. */
  private auth(n: string, key: string): Reg {
    const r = this.reg(n, key), b = this.births[n]
    return r && (!b || regNewer(r, b)) ? r : b ?? [0, '']
  }
  /** has anybody written it, on the sheet as it is? */
  private said(n: string, key: string): boolean { const r = this.reg(n, key), b = this.births[n]; return !!r && (!b || regNewer(r, b)) }
  /** what is kept of a cell whose row or column is deleted, if it is the last word on it */
  private parked(n: string, key: string): { v?: unknown; r: Reg } | undefined {
    const e = this.stash[n]?.[key]
    return e && cmpReg(e.r, this.auth(n, key)) === 0 ? e : undefined
  }
  /** replay dead-window property values that out-rank a resurrecting insert */
  private replayStash(node: Record<string, unknown>, id: string, birth: Reg): void {
    const st = this.stash[id]
    if (!st) return
    for (const [k, ent] of Object.entries(st)) {
      if (isCvKey(k)) continue // not a property of the node — see stashNode
      const r = this.reg(id, k)
      if (!r || !regNewer(r, birth)) continue
      if (cmpReg(ent.r, r) !== 0) continue
      this.putKey(id, node, k, clone(this.inward(id, k, ent.v)))
    }
    this.dropStash(id)
  }

  /**
   * Settle parked cell values whose row and column are both live again.
   *
   * The stash is written by four different events (a row dies, a column dies,
   * a write lands on something dead, a column payload covers a row we lack)
   * and read by four more, and making every pair agree on WHO reclaims WHAT
   * was where the ordering bugs lived. This is the single rule instead: a
   * parked value belongs to the document as soon as its row and its column are
   * both there, provided it still holds the cell's authority. If it does not,
   * something newer won and the parked copy is forgotten.
   *
   * Runs after every batch. Costs O(parked), which is O(edits) and shrinks as
   * entries are consumed — never O(rows).
   */
  private reconcileParked(doc: DashDoc): void {
    for (const node of Object.keys(this.stash)) {
      if (node[0] !== 'r') continue // sheet/column property stashes settle on rebirth
      const sh = nodeSheet(node)
      const rid = Number(nodeTail(node))
      const sheet = tableOf(doc, sh)
      if (!sheet || this.dead(node) || !rleHas(sheet.rids, rid)) continue
      const st = this.stash[node]
      for (const k of Object.keys(st)) {
        const col = keyCol(k)
        if (this.dead(colNode(sh, col))) continue // may yet be dug up
        const live = sheet.columns.some((c) => c.id === col)
        if (!live) continue // the column's insert has not landed here yet
        const claims = !isVKey(k) || this.rowNames(node, col)
        const r = this.cellAuth(sh, rid, k, claims)
        // Same rule replayStashRow applies, and it has to be the same rule or
        // the two readers of the stash disagree again: when the row's current
        // birth does not CLAIM this column, the parked entry is the cell's last
        // word and only something strictly newer displaces it. Asking for a
        // register that may never have existed (the value arrived in an earlier
        // insert's payload, and `rnamed` has since been overwritten by a second
        // resurrection) dropped the value here too — on every replica except
        // the second resurrector. Seeds 374 and 184.
        const auth = claims ? r : (r && regNewer(r, st[k].r) ? r : st[k].r)
        // THE ROW'S OWN REBIRTH BEATS IT TOO, and this is the rule that was
        // here in `replayStashRow` and missing here — the exact asymmetry that
        // file keeps warning about, "the two readers of the stash disagree".
        //
        // An entry only reaches this reader when `replayStashRow` had to KEEP
        // it (the column was buried at the moment the row came back), so it is
        // the rebirth's loser arriving by the slower road. Without the check it
        // was written back unconditionally: the replica that happened to hold a
        // parked copy restored a hand correction that every replica reaching
        // the same rebirth through `replayStashRow` had correctly dropped.
        // Same registers, same births, same tombs, one workbook with an extra
        // override — rig seed 520 at ACTORS=4 (a3 wrote an override at lamport
        // 19, a2 deleted and resurrected the row at 20/21, and only a3's own
        // parked copy came back).
        //
        // OVERRIDE KEYS ONLY, deliberately narrow. An insert never carries an
        // override — `applyOvr` says so in its own words ("no `rnamed`
        // exception here, unlike cell values") — so for `o␟col` / `q␟col` a
        // rebirth is an unconditional supersede and this is simply the rule
        // the other reader already applies.
        //
        // Cell VALUES are not touched, and that is measured rather than
        // cautious: extending it to `v␟col` (where a payload CAN claim the
        // column, so the question is genuinely about the claim) diverged a
        // value at ACTORS=5 seed 226 — a number that survived on the replica
        // holding the parked copy and not on the one that had it in the
        // document. Those paths are tuned by five closed seeds; this hole was
        // in the override half, and the fix belongs there.
        const rb = this.births[node]
        // `auth` may be undefined here (a key whose register never existed);
        // nothing does not out-stamp a birth, so it is superseded too.
        if (!isVKey(k) && rb && (!auth || !regNewer(auth, rb))) { delete st[k]; continue }
        // The column's own birth beats anything parked before it: a value a
        // row was holding for a column that has since been (re)created belongs
        // to the creation, not to the row.
        const cb = this.births[colNode(sh, col)]
        // ...and so does the SHEET's: a value parked before an undone sheet
        // delete re-inserted the sheet belongs to the sheet as it was deleted.
        const sb = this.births[shNode(sh)]
        if (sb && !regNewer(st[k].r, sb)) { delete st[k]; continue }
        if (auth && cmpReg(st[k].r, auth) === 0 && !(cb && !regNewer(st[k].r, cb))) {
          dbg(node, `settle parked ${k} := ${JSON.stringify(st[k].v)}`)
          if (isVKey(k)) { if (room(sheet, col)) this.putVals(doc, sheet, col, [[rid, st[k] as Val]]) }
          else {
            // Merged by half — replayStashRow's reasoning, and it has to be the
            // same rule here or the two readers of the stash disagree again.
            const okey = `${col}:${rid}`
            applyPatch(doc, {
              op: 'setOverrides', sheet: sh, keys: [okey],
              v: [ovMerge(sheet.cells?.[okey],
                st[k].v === undefined ? null : clone(this.inward(node, k, st[k].v)) as CellOverride, oHalf(k))],
              dropEmpty: true,
            })
          }
        }
        delete st[k] // consumed, or superseded by something newer
      }
      if (!Object.keys(st).length) delete this.stash[node]
    }
  }

  /** rebuild sheet and column order from pos registers (rows are maintained
   *  incrementally by the RGA — a global row sort would be O(rows) per op) */
  private rematerialize(doc: DashDoc, named = false): void {
    // (of two columns with one name the first is meant by it: colnames.ts)
    const old = !named && doc.sheets.some((s) => s.kind === 'table' && new Set(s.columns.map((c) => String(c.name).trim().toLowerCase())).size < s.columns.length) ? this.names() : null
    this.reorder(doc)
    if (old) this.rename(doc, old)
  }
  private reorder(doc: DashDoc): void {
    const ord = (n: string) => (this.pos[n] ? this.pos[n].o : '')
    const cmp = (x: string, y: string) => {
      const a = ord(x)
      const b = ord(y)
      if (a !== b) return a < b ? -1 : 1
      return x < y ? -1 : 1
    }
    doc.sheets.sort((s1, s2) => cmp(shNode(s1.id), shNode(s2.id)))
    for (const s of doc.sheets) {
      if (s.kind !== 'table') continue
      s.columns.sort((c1, c2) => cmp(colNode(s.id, c1.id), colNode(s.id, c2.id)))
    }
  }

  // --- state-based merge (file forks, late joiners, catch-up beyond the log) -

  /**
   * Merge a remote (doc, state) pair into ours. Register-wise LWW with value
   * adoption from the winning side, liveness max, and a symmetric row-order
   * interleave. merge(A←B) followed by merge(B←A) must leave both identical,
   * which is why nothing here may consult "which side is local".
   */
  mergeSnapshot(doc: DashDoc, rdoc: DashDoc, rstate: SyncStateJSON): ApplyResult {
    // All of it or nothing (§6.9b, rule 10): what is not a workbook changes nothing here.
    if (!rstate || rstate.v !== SYNC_V || !isBook(rdoc, rstate)) return { changed: false, structure: false }
    const there = this.typedThere(doc)
    try { const res = this.whole(doc, () => this.mergeAll(doc, { ...rdoc, sheets: [...rdoc.sheets, ...Object.values(rstate.attic ?? {})] }, rstate)); this.typedGone(doc, there, rstate.vv ?? {}); return res } finally { this.asOf = null }
  }
  private mergeAll(doc: DashDoc, rdoc: DashDoc, rstate: SyncStateJSON): ApplyResult {
    const res: ApplyResult = { changed: false, structure: false }
    this.overlooked(rdoc, rstate)
    // (one that this copy left out when it was saved comes from somebody who may know less than it did)
    const behind = Object.entries(this.vv).some(([a, n]) => a !== this.actor && n > (typeof rstate.vv?.[a] === 'number' ? rstate.vv[a] : 0))
    const poor = new Set<unknown>(Array.isArray(rstate.thin) ? rstate.thin : [])
    for (const s of rdoc.sheets) if (!behind && !poor.has(s.id)) this.thin.delete(s.id); else if (this.tombs[shNode(s.id)] && !doc.sheets.some((x) => x.id === s.id)) this.thin.add(s.id)
    const knew = { ...this.vv }, had = new Map<string, Reg>()
    if (this.gave.size || this.aged.size) for (const [n, m] of Object.entries(this.regs)) if (n[0] === 'r') for (const k of Object.keys(m)) had.set(`${n} ${k}`, this.ageAt(n, k))
    const news = Object.entries(rstate.vv ?? {}).some(([a, n]) => typeof n === 'number' && n > (this.vv[a] ?? 0))
    // Every map in the state is keyed by a remote node id, actor or register
    // name, and the document's sheets and columns are inserted by their ids —
    // one unsafe key anywhere and the WHOLE snapshot is refused. A snapshot is
    // an optimisation; ops still converge without it.
    if (hasUnsafeKeys(rstate)) return res
    this.cameTo(rstate)
    rdoc.sheets.forEach((s) => keyComments(s))
    this.lamport = heard(rstate.lamport, this.lamport)
    if (rstate.cut) this.partial = true
    // (one that is in what is here already, though it is not kept any more, is no news: formulas written since know of it)
    for (const o of Array.isArray(rstate.mvs) ? rstate.mvs.slice(-MOVES_KEPT) : []) if (isKeptMove(o) && o.s > (this.vv[o.a] ?? 0)) this.moved(o)
    this.undosIn(rstate.undos, rstate.vv ?? {})
    this.takenBy(rstate.taken, rstate.vv ?? {})
    this.knewIn(rstate.knew)
    for (const [a, s] of Object.entries(rstate.vv ?? {})) {
      if ((this.vv[a] ?? 0) < s) {
        this.vv[a] = s
        if (a === this.actor) this.seq = s
        this.gap[a] = (this.gap[a] ?? []).filter((o) => o.s > s)
        res.changed = true
      }
    }

    // --- rows and columns of spreadsheets, first: everything below is about places, and what
    // leaves with a line here is parked under the stamps that it has here
    this.doc = doc
    rstate = this.bornApart(rstate)
    const theirs = new Theirs(rdoc, rstate), was = this.lines
    for (const rs of rdoc.sheets) if (rstate.want?.[rs.id] !== undefined) rs.name = rstate.want[rs.id]
    const old = this.names(), called = new Map(doc.sheets.map((s) => [s.id, clone(this.auth(shNode(s.id), 'name'))]))
    this.mergeLines(doc, theirs, res)

    const rebirths: string[] = []
    for (const [id, r] of Object.entries(rstate.births ?? {})) {
      if (this.births[id] && !regNewer(r, this.births[id])) continue
      if (id[0] === 's' && !rdoc.sheets.some((s) => shNode(s.id) === id)) continue // (said of a sheet that did not come along)
      if (id[0] === 's') { this.version(nodeSheet(id)); this.supersede(doc, nodeSheet(id), r, res) }
      this.births[id] = clone(r)
      if (id[0] === 'c') this.anew_(id, tableOf(doc, nodeSheet(id))?.columns.find((c) => c.id === nodeTail(id)), tableOf(rdoc, nodeSheet(id))?.columns.find((c) => c.id === nodeTail(id)))
      rebirths.push(id)
      if (id[0] === 's') {
        const b = rstate.born?.[nodeSheet(id)]
        if (b) this.born[nodeSheet(id)] = clone(b); else delete this.born[nodeSheet(id)]
        this.dropOld(nodeSheet(id), r)
        if (rstate.base?.[nodeSheet(id)]) this.base[nodeSheet(id)] = clone(rstate.base[nodeSheet(id)])
      }
      // a row's place and the columns it claims are its insert's
      if (rstate.rpos?.[id] !== undefined) this.rpos[id] = rstate.rpos[id]
      if (rstate.rnamed?.[id]) this.rnamed[id] = clone(rstate.rnamed[id]); else delete this.rnamed[id] // (an insert that puts a row back names none: `bornApart` has kept what the one before it named)
    }
    for (const [id, r] of Object.entries(rstate.tombs ?? {})) {
      if (this.tombs[id] && !regNewer(r, this.tombs[id])) continue
      this.tombs[id] = clone(r)
      res.changed = true
      if (id[0] === 's') res.structure = true
    }
    const anew = new Set(rebirths)
    for (const [n, m] of Object.entries(rstate.gaps ?? {})) for (const [k, r] of Object.entries(m)) {
      // (a value that came here with its row is as old as that; not when the row's insert is only now taken from them)
      const had = n[0] === 'r' && !anew.has(n) ? this.cellAuth(nodeSheet(n), Number(nodeTail(n)), k, this.rowNames(n, keyCol(k))) : this.reg(n, k), g = this.gaps[n]?.[k]
      if ((had && !regNewer(r, had)) || (g && !regNewer(r, g))) continue
      ;(this.gaps[n] ??= {})[k] = clone(r)
    }
    for (const [n, m] of Object.entries(rstate.asTyped ?? {})) for (const [k, e] of Object.entries(m)) if (!this.asTyped[n]?.[k] || regNewer(e.r, this.asTyped[n][k].r)) (this.asTyped[n] ??= {})[k] = clone(e)
    this.gapsDue = true
    // (what they know of a sheet that they left out, we may not have heard: when it is shown again somebody is asked)
    if (news) for (const l of [rstate.less, rstate.thin]) if (Array.isArray(l)) for (const id of l) this.suspect(id)
    for (const [id, r] of Object.entries(rstate.backs ?? {})) if (!this.backs[id] || regNewer(r, this.backs[id])) { this.backs[id] = clone(r); res.changed = res.structure = true }
    for (const [id, k] of Object.entries(rstate.rpos ?? {})) {
      // (where a row stood in the version of the dataset before this one is no news either)
      const n = shNode(nodeSheet(id)), sb = this.births[n], theirs = rstate.births?.[n], own = rstate.births?.[id]
      if (sb && !(theirs && cmpReg(sb, theirs) === 0) && !(own && regNewer(own, sb))) continue
      if (!(id in this.rpos)) this.rpos[id] = k
    }
    // Baselines: identical for two copies of one file, but two copies adopted
    // at DIFFERENT points in a file's history disagree about which rows were
    // there to begin with. Union them symmetrically so both sides derive the
    // same keys — the alternative is two forks that each think the other's
    // rows belong somewhere else.
    /** sheets whose baselines differ, where a key means two places */
    const mixed = new Set<string>()
    for (const [id, b] of Object.entries(rstate.base ?? {})) {
      const mine = this.base[id], born = this.births[shNode(id)], theirBorn = rstate.births?.[shNode(id)]
      // (theirs is of the version before the one that is here)
      if (born && !(theirBorn && cmpReg(born, theirBorn) === 0)) continue
      if (!mine) { this.base[id] = clone(b); continue }
      if (JSON.stringify(mine) === JSON.stringify(b)) continue
      mixed.add(id)
      const merged = mergeOrder(rleExpand(mine), rleExpand(b), () => undefined)
      if (merged.length !== rleCount(mine)) this.base[id] = rleCompress(merged)
    }
    for (const [id, rp] of Object.entries(rstate.pos ?? {})) {
      const cur = this.pos[id]
      if (!cur || regNewer(rp.r, cur.r)) { this.pos[id] = clone(rp); res.changed = true; res.structure = true }
    }

    this.stale = true
    // Which sheet has which name, before any formula of theirs is read.
    for (const rs of rdoc.sheets) {
      const n = shNode(rs.id), s = doc.sheets.find((x) => x.id === rs.id), r = nameOf(rstate, n)
      if (!s || !regNewer(r, called.get(rs.id)!)) continue
      s.name = rs.name
      delete this.want[rs.id]
      if (rstate.regs?.[n]?.name) this.setReg(n, 'name', clone(rstate.regs[n].name))
      res.changed = res.structure = true
    }
    this.coming = rdoc.sheets.filter((s) => !doc.sheets.some((x) => x.id === s.id && (x.kind === s.kind || !rebirths.includes(shNode(s.id))))).map((s) => ({ ...tableIn(s), id: s.id, name: ((x) => (x ? this.called(x) : s.name))(doc.sheets.find((x) => x.id === s.id)), kind: s.kind, ...(doc.sheets.some((x) => x.id === s.id) ? {} : { r: nameOf(rstate, shNode(s.id)) }) }))
    this.rename(doc, old)
    // (until all of theirs is here everything is read by these names, whichever of the columns has its new one by then)
    let mid = this.names()
    rdoc = theirs.inFrameOf(this, mid)
    this.coming = []
    this.asOf = mid

    // --- structure: sheets, then per-sheet rows and columns
    const came: string[] = []
    for (const rs of rdoc.sheets) {
      const n = shNode(rs.id), i = doc.sheets.findIndex((s) => s.id === rs.id)
      // (put in again as another kind of sheet: that one takes the place of ours)
      if (i >= 0 && doc.sheets[i].kind === 'canvas' && rs.kind === 'table' && !rebirths.includes(n)) this.waitTable(rs, rstate)
      if (i >= 0 && (doc.sheets[i].kind === rs.kind || !rebirths.includes(n))) continue
      if (i >= 0 && doc.sheets[i].kind === 'table' && rs.kind === 'canvas') this.takenIn(doc.sheets[i] as TableSheet, 'range', () => true, rs)
      if (i >= 0) { if (doc.sheets[i].kind === 'canvas') this.wait(n, this.since(doc.sheets[i] as CanvasSheet, this.births[n])); this.stashNode(doc.sheets[i] as unknown as Record<string, unknown>, n); this.stashMembers(doc.sheets[i]); doc.sheets.splice(i, 1) }
      doc.sheets.push(clone(rs))
      if (i >= 0) this.replayStash(doc.sheets[doc.sheets.length - 1] as unknown as Record<string, unknown>, n, this.births[n]) // (what was set on it since)
      // (and on a column of it, by somebody who had not heard yet that it was a spreadsheet)
      const now = doc.sheets[doc.sheets.length - 1]
      if (now.kind === 'table') this.replayColumnStash(now)
      came.push(n)
      theirs.takeSheet(this, rs.id)
      for (const [k, r] of Object.entries(rstate.regs?.[n] ?? {})) if (isCvKey(k) && (!this.reg(n, k) || regNewer(r, this.reg(n, k)))) this.setReg(n, k, clone(r))
      this.seedColumnPos(rs)
      if (rs.kind === 'table') {
        this.rids[rs.id] = clone(rs.rids)
        this.base[rs.id] ??= clone(rs.rids)
      }
      res.changed = res.structure = true
    }
    const rById = new Map(rdoc.sheets.map((s) => [s.id, s]))
    for (const s of doc.sheets) {
      if (s.kind !== 'table') continue
      const rsheet = rById.get(s.id)
      const rt = rsheet && rsheet.kind === 'table' ? rsheet : undefined
      this.mergeColumns(doc, s, rt, res, (n) => theirs.take(this, n, 'formula'))
      this.mergeRows(doc, s, rt, rstate, res, mixed.has(s.id))
    }

    // --- whole-node assignments the remote saw and we did not
    const back = new Map<string, string[]>()
    // (a row or a column put in before the dataset itself was put in again is not news: that says how they are, as in `applyIns`)
    const before = (id: string): boolean => { const sb = this.births[shNode(nodeSheet(id))]; return (id[0] === 'r' || (id[0] === 'c' && !isCmNode(id))) && !!sb && !regNewer(this.births[id], sb) }
    for (const id of rebirths) if (id[0] === 'r' && !this.dead(id) && !before(id)) (back.get(nodeSheet(id)) ?? back.set(nodeSheet(id), []).get(nodeSheet(id))!).push(id)
    for (const id of rebirths) {
      if (this.dead(id) || before(id)) continue
      if (id[0] === 'r') { if (back.has(nodeSheet(id))) { this.fromBefore(doc, rdoc, rstate, theirs, back.get(nodeSheet(id))!); back.delete(nodeSheet(id)) } continue } // (its place: mergeRows)
      const src = remoteNode(rdoc, id)
      const dst = localNode(doc, id)
      if (!src || !dst) continue
      if (came.includes(id)) continue
      this.assignNode(dst, src, id, this.births[id], id[0] !== 's' ? ['id'] : dst.kind === 'canvas' ? [...SHEET_STRUCTURAL, 'cols', 'rows'] : SHEET_STRUCTURAL)
      // (its columns are assigned with it, but for what was set on one since)
      if (id[0] === 's' && dst.kind === 'table') for (const c of dst.columns as Column[]) {
        const rc = (src.columns as Column[]).find((x) => x.id === c.id), n = colNode(nodeSheet(id), c.id), b = this.births[n]
        if (rc && !(b && regNewer(b, this.births[id]))) this.assignNode(c as unknown as Record<string, unknown>, rc as unknown as Record<string, unknown>, n, this.births[id], ['id'])
      }
      // (its formula, with what is known of it: it may name a column that comes with this)
      if (id[0] === 'c' && !this.said(id, 'formula')) theirs.take(this, id, 'formula')
      // (and a value from before that, which is not in it, goes: whoever hears of it as an edit has theirs)
      if (id[0] === 'c') { const t = tableOf(doc, nodeSheet(id)), c = t?.columns.find((x) => colNode(t.id, x.id) === id); if (t && c) this.handBack(t, c, this.births[id], rstate.vv ?? {}) }
      if (id[0] === 'c' || dst.kind === 'table') this.fromBefore(doc, rdoc, rstate, theirs, [id])
      if (id[0] === 's') theirs.takeProps(this, id, (k) => (k.startsWith('formula:') ? this.said(colNode(nodeSheet(id), k.slice(8)), 'formula') : this.said(id, k)))
      res.changed = true
      if (id[0] === 's') res.structure = true
    }

    // --- the cells of spreadsheets: of each the later write, wherever either side keeps it
    for (const rs of rdoc.sheets) if (rs.kind === 'canvas') this.mergeCells(doc, theirs, rs.id, was, res, came.includes(shNode(rs.id)))

    // --- property registers: the winning side's value lives in its document
    for (const [node, keys] of Object.entries(rstate.regs ?? {})) {
      for (const [key, rr] of Object.entries(keys)) {
        // the sender's room, identity and permissions are not content
        if (node === DOC_NODE && isLocalOnlyDocKey(key)) continue
        if (!regNewer(rr, this.reg(node, key))) continue
        if (node[0] === 's' && key === 'comments') {
          // An old build's list. A part the sender holds a register for comes
          // through that register instead, with its own stamp.
          const mine = doc.sheets.find((s) => shNode(s.id) === node)
          const b = this.births[node]
          const theirs = rById.get(nodeSheet(node)) as { comments?: unknown } | undefined
          if (!mine || !theirs || (b && !regNewer(rr, b))) continue
          this.mergeOldComments(doc, mine.id, mine, theirs.comments, rr, res, (n, k) => !!rstate.regs?.[n]?.[k])
          continue
        }
        if (node[0] === 's' && isCvKey(key) && doc.sheets.some((s) => shNode(s.id) === node)) continue // (above)
        this.setReg(node, key, clone(rr))
        if (node !== DOC_NODE) {
          const b = this.births[node]
          // superseded by a whole-node assignment (a row that is put in says nothing of a column that it does not name)
          if (b && !regNewer(rr, b) && !(node[0] === 'r' && isVKey(key) && (!this.rowNames(node, keyCol(key)) || (cmpReg(rr, b) === 0 && this.notHere(node, key, rr))))) continue
          const sb = node[0] === 'c' && !isCmNode(node) ? this.births[shNode(nodeSheet(node))] : undefined
          if (sb && !regNewer(rr, sb)) continue // …and a column of a sheet that was put in again (`applySet`)
        }
        if (node[0] === 'r') { this.mergeCellReg(doc, rdoc, theirs, rstate, node, key, rr); continue }
        if (isCmNode(node)) {
          // A comment part: its value lives in the remote thread (or in the
          // remote stash, when the thread is gone over there).
          const sh = shNode(nodeSheet(node))
          const sb = this.births[sh]
          if (sb && !regNewer(trueReg(rr), sb)) continue
          const got = remotePart(rdoc, rstate.stash, node, key, rr)
          if (got.found && applyCommentPart(this, doc, node, key, got.v, rr)) res.changed = true
          continue
        }
        if (node[0] === 's' && isCvKey(key)) continue // (of a sheet that is not here)
        // (or it is about a column of a dataset that is a spreadsheet here: it may be one again)
        if (node !== DOC_NODE && (this.dead(node) || (node[0] === 'c' && !localNode(doc, node)))) {
          const src = remoteNode(rdoc, node)
          const rstash = rstate.stash?.[node]?.[key]
          if (src) { // (nothing: taken off, or gone with the lines it was about)
            const v = theirs.value(node, key) ?? src[key]
            ;(this.stash[node] ??= {})[key] = v === undefined ? { r: clone(rr) } : { v: clone(v), r: clone(rr) }
          }
          else if (rstash) (this.stash[node] ??= {})[key] = clone(rstash)
          continue
        }
        const src = node === DOC_NODE ? (rdoc as unknown as Record<string, unknown>) : remoteNode(rdoc, node)
        const dst = node === DOC_NODE ? (doc as unknown as Record<string, unknown>) : localNode(doc, node)
        if (!src && dst && node !== DOC_NODE) { // it is deleted over there, and what was set of it kept
          const e = rstate.stash?.[node]?.[key]
          if (!e || cmpReg(e.r, rr) !== 0) continue
          this.putKey(node, dst, key, clone(this.inward(node, key, e.v)))
          res.changed = res.structure = true
          continue
        }
        if (!src || !dst) continue
        if (node === DOC_NODE) writeDocKey(doc, key, readDocKey(rdoc, key))
        else this.putKey(node, dst, key, src[key])
        theirs.take(this, node, key)
        res.changed = true
        if (node === DOC_NODE || node[0] === 's') res.structure = true
      }
    }
    for (const key of Object.keys(rstate.regs?.[DOC_NODE] ?? {})) {
      if (key.startsWith('names.')) this.foldNameCase(doc, key)
    }
    // a value that is missing here, and came to them with its row
    for (const [n, m] of Object.entries(this.gaps)) if (n[0] === 'r') for (const [k, r] of Object.entries(m)) {
      const b = rstate.births?.[n]
      if (!isVKey(k) || !b || cmpReg(b, r) !== 0 || !rstate.rnamed?.[n]?.includes(keyCol(k)) || rstate.gaps?.[n]?.[k] || this.reg(n, k)) continue
      const t = tableOf(rdoc, nodeSheet(n))
      if (!t?.data[keyCol(k)] || !rleHas(t.rids, Number(nodeTail(n)))) continue
      this.setReg(n, k, clone(r))
      this.mergeCellReg(doc, rdoc, theirs, rstate, n, k, r)
    }
    const hid = Lines.fromJSON(rstate.hid)
    for (const sh of hid.sheets()) for (const ax of ['row', 'col'] as const) this.hid = this.hid.with(sh, ax, this.hid.of(sh, ax).withAll(hid.of(sh, ax)))
    for (const sh of this.hid.sheets()) for (const ax of ['row', 'col'] as const) if (this.rehide(doc, sh, ax)) res.changed = res.structure = true
    this.asOf = null
    this.rename(doc, mid)
    mid = this.names()
    // what waited here for a line or a sheet that this brought, and what waits there
    for (const node of Object.keys(this.pending)) if (node[0] === 'l' && this.blocks.has(node.slice(2))) this.drainPending(doc, node, res)
    for (const id of new Set([...rebirths, ...came])) if (id[0] === 's') { this.drainPending(doc, id, res); this.drainSheet(doc, nodeSheet(id)) }
    this.drainLines(doc, res)
    for (const ps of Object.values(rstate.pending ?? {})) for (const op of ps) this.applyEffect(doc, clone(op), res)
    this.reconcileParked(doc)
    if (reconcileComments(this, doc)) res.changed = true
    if (res.structure) this.rematerialize(doc, true)
    this.hideNow(doc)
    this.rename(doc, mid)
    this.unparkAll(doc, res)
    this.readAgain(doc, true)
    this.writeLines(doc)
    this.snapRids(doc)
    this.checkGaps(doc)
    this.agesIn(rstate.ages)
    if (this.withdrawn.size) { this.sweep = true; this.takeOut(doc) } // (now that it is known how old each value is)
    if (this.gave.size || this.aged.size) this.cameWith(rdoc, rstate, knew, had)
    if (this.mine.size) this.mineAgain(doc)
    return res
  }

  /** Edits that wait for a row or a column of a dataset that a state has brought */
  private drainLines(doc: DashDoc, res: ApplyResult): void {
    for (const n of Object.keys(this.pending)) {
      if ((n[0] !== 'r' && n[0] !== 'c') || isCmNode(n) || this.dead(n)) continue
      const t = tableOf(doc, nodeSheet(n)), id = nodeTail(n)
      if (t && (n[0] === 'r' ? rleHas(t.rids, Number(id)) : t.columns.some((c) => c.id === id))) this.drainPending(doc, n, res)
    }
  }

  /** A sheet was put in whole at `r`, elsewhere: what is older here is not in it. */
  private supersede(doc: DashDoc, sh: string, r: Reg, res: ApplyResult): void {
    const n = shNode(sh), sheet = canvasOf(doc, sh), b = this.placing(doc, sh), late = (k: string): boolean => { const at = this.reg(n, k); return !!at && regNewer(at, r) }
    for (const [k, e] of Object.entries(this.stash[n] ?? {})) if (isCvKey(k) && !regNewer(e.r, r)) delete this.stash[n][k]
    if (!sheet) return
    for (const [a1, c] of Object.entries(sheet.cells)) {
      const k = b.cx.key(sh, a1), m = (late(cvKey(k)) ? 0 : 1) | (late(cvPKey(k)) ? 0 : 2)
      if (m) b.cells.set(a1, cvMerge(c, null, m))
      if (m & 1) this.note(n, cvKey(k), undefined)
    }
    for (const [w, bag, to] of [['w', sheet.cols, b.cols], ['h', sheet.rows, b.rows]] as const) for (const k of Object.keys(bag ?? {})) if (!late(cvZKey(w, b.cx.sizeKey(sh, w + k).slice(1)))) to[k] = null
    this.write(doc, b, res)
  }

  /** `was`: the lines as they were here before this merge. `came`: the sheet is theirs, only
   *  what has no place in it is left to do. */
  private mergeCells(doc: DashDoc, theirs: Theirs, sh: string, was: Lines, res: ApplyResult, came = false): void {
    const b = this.placing(doc, sh), before = this.cx(was)
    if (!b.sheet) return
    const all = came || !!this.births[b.n] || !!theirs.birth(sh) || this.lines.moved(sh)
    for (const [key, v, r] of theirs.values(sh, all)) {
      if (came && this.at(b, key) !== null) continue
      // (what is in the file has no stamp: it is missing here only where the line was not here)
      const here = r[0] || came || (key[0] === 'w' || key[0] === 'h' ? before.sizeAt(sh, key[0] + cvAddr(key)) : before.addr(sh, cvAddr(key))) === null
      this.place(b, key, v, r, here ? 'lost' : 'new')
    }
    this.unpark(b)
    this.write(doc, b, res)
  }

  /**
   * Defined names are case-insensitive (`sales` and `SALES` are ONE name), but
   * their registers are keyed by spelling. Two people defining the two
   * spellings at once would otherwise both keep theirs, the replicas would
   * hold the keys in different orders, and the engine (last key wins) would
   * compute different values from one converged document. So within a
   * case-group the NEWEST register decides: its spelling stays (if it is a
   * set) and every other spelling leaves the document. A function of the
   * register state alone, so every replica folds to the same table.
   */
  private foldNameCase(doc: DashDoc, key: string): void {
    const lower = key.slice('names.'.length).toLowerCase()
    const regs = this.regs[DOC_NODE] ?? {}
    let win: string | undefined
    for (const k of Object.keys(regs)) {
      if (!k.startsWith('names.') || k.slice('names.'.length).toLowerCase() !== lower) continue
      if (win === undefined || regNewer(regs[k], regs[win])) win = k
    }
    const names = doc.names as Record<string, unknown> | undefined
    if (win === undefined || !names) return
    for (const n of Object.keys(names)) {
      if (n.toLowerCase() === lower && `names.${n}` !== win) delete names[n]
    }
  }

  /** A dataset, or a column or a row of one, was put in again by somebody else: its cells are theirs, but for what was
   *  written here since. (Not every value has a register: what came with the insert has not.) */
  private fromBefore(doc: DashDoc, rdoc: DashDoc, rstate: SyncStateJSON, theirs: Theirs, ids: readonly string[]): void {
    // (one dataset, one column, or some rows of one: rows together, or a thousand of them would take a thousand times as long)
    const id = ids[0], sh = nodeSheet(id), rows = id[0] === 'r', t = tableOf(doc, sh), rt = tableOf(rdoc, sh)
    if (!t || !rt) return
    const rids = rows ? ids.map((x) => Number(nodeTail(x))) : rleExpand(t.rids), some = new Set(rows ? rids : []), at = new Map(rleExpand(rt.rids).map((rid, i) => [rid, i]))
    const cols = id[0] === 'c' ? [nodeTail(id)] : t.columns.map((c) => c.id), scope = new Set(cols)
    /** ours is later than the insert, and than theirs. (A row that is put in says nothing of a column that it does not name.) */
    const ours = (node: string, key: string): boolean => {
      let r = this.reg(node, key), rr = rstate.regs?.[node]?.[key]
      const b = this.births[rows ? node : id], says = !rows || !isVKey(key) || this.rowNames(node, keyCol(key))
      if (!b || (rows && this.beforeColumn(rstate, node, key))) return true
      if (!rows && isVKey(key)) { // (a value that came with its row is as old as the row, on either side)
        const c = keyCol(key), mine = this.rowNames(node, c) ? this.births[node] : undefined, its = rstate.rnamed?.[node]?.includes(c) ? rstate.births?.[node] : undefined
        if (mine && !(r && regNewer(r, mine))) r = mine
        if (its && !(rr && regNewer(rr, its))) rr = its
      }
      return !!r && (says ? regNewer(r, b) && !(rr && regNewer(rr, r)) : !rr || regNewer(r, rr))
    }
    const have = new Map(rleExpand(t.rids).map((rid, i) => [rid, i]))
    for (const c of cols) {
      const rd = rt.data[c], theirs_ = rt.columns.find((x) => x.id === c), type = typeIn(theirs_), to: number[] = [], v: unknown[] = []
      if (!rd || !room(t, c)) continue
      if (!rows && (rd.enc === 'dict' || rd.enc === 'raw') && t.data[c].enc !== 'pack' && (t.data[c].enc !== rd.enc || (t.data[c] as { v?: unknown[] }).v?.some((x) => isOdd(x, type)))) {
        // (stored as they store it, as `resetColumnValues` does: the same value would be text here and a number there)
        const n = rleCount(t.rids), all = rleExpand(t.rids), v = all.map((rid, i) => {
          // (where the edit noted here is one that they have, what stands here may still be from before it)
          const node = rowNode(sh, rid), r = this.cellAuth(sh, rid, vKey(c), this.rowNames(node, c)), its = authIn(rstate, node, c)
          const x = this.stoodThere(t, c, i, rid, r)
          return r && its && cmpReg(r, its) === 0 && !this.typedOf(node, vKey(c), r) ? this.readsAs(x, theirs_) ?? null : this.valShown(t, rid, c, x, theirs_) ?? null
        })
        t.data[c] = rd.enc === 'dict' ? { enc: 'dict', dict: [], idx: new Array(n).fill(null) } : { enc: 'raw', v: new Array(n).fill(null) }
        applyPatch(doc, { op: 'setCells', sheet: sh, col: c, rids: all, v })
      }
      const d = t.data[c]
      for (const rid of rids) {
        const i = have.get(rid), j = at.get(rid)
        // (a row that they have not got: the column is as they put it in, and says nothing there, as for who hears it as an edit)
        if (i === undefined || (j === undefined && rows)) continue
        const now = readCell(d, i) ?? null, then = j === undefined ? null : this.valShown(t, rid, c, this.theirs_(rstate, rt, c, j, rid)) ?? null
        if (now === then || same(now, then) || ours(rowNode(sh, rid), vKey(c))) continue
        to.push(rid)
        v.push(clone(then))
      }
      if (to.length) applyPatch(doc, { op: 'setCells', sheet: sh, col: c, rids: to, v })
    }
    const inIt = rows ? (k: string): boolean => some.has(Number(k.slice(k.indexOf(':') + 1))) : (k: string): boolean => id[0] === 's' || scope.has(k.slice(0, k.indexOf(':')))
    // (written together: each time the corrections are written they are all counted)
    const keys: string[] = [], put: Array<CellOverride | null> = []
    for (const k of new Set([...Object.keys(t.cells ?? {}), ...Object.keys(rt.cells ?? {})])) {
      const c = k.slice(0, k.indexOf(':')), rid = Number(k.slice(c.length + 1)), node = rowNode(sh, rid)
      if (!inIt(k) || !t.columns.some((x) => x.id === c) || !have.has(rid) || (rows && !at.has(rid)) || same(t.cells?.[k] ?? null, rt.cells?.[k] ?? null)) continue
      let now: CellOverride | null | undefined = t.cells?.[k], took = false
      const back = this.births[node]
      for (const key of [oKey(c), oPKey(c)]) {
        if (ours(node, key)) continue
        // (nor is one from before its row was put in again: `applyOvr`)
        const gone = back && !regNewer(rstate.regs?.[node]?.[key] ?? [0, ''], back)
        now = ovMerge(now ?? undefined, gone ? null : clone(rt.cells?.[k]) ?? null, oHalf(key))
        took = true
        if (gone) continue
        theirs.take(this, node, key)
      }
      if (took) { keys.push(k); put.push(now ?? null) }
    }
    if (keys.length) applyPatch(doc, { op: 'setOverrides', sheet: sh, keys, v: put, dropEmpty: true })
  }

  /** one cell register during a snapshot merge: read the winner's value out of
   *  the remote's columnar arrays and write it into ours by rid */
  private mergeCellReg(doc: DashDoc, rdoc: DashDoc, theirs: Theirs, rstate: SyncStateJSON, node: string, key: string, rr: Reg): void {
    const sh = nodeSheet(node)
    const rid = Number(nodeTail(node))
    const col = keyCol(key)
    const sheet = tableOf(doc, sh)
    const rsheet = tableOf(rdoc, sh)
    const rAt = rsheet ? rleIndex(rsheet.rids, rid) : -1
    // (a value from before the sheet or the column was put in again is not in it, as for an edit that arrives: `applyCell`)
    // (…and a row that was put in, only of the columns that it names)
    for (const n of [shNode(sh), colNode(sh, col), ...(isVKey(key) && (!this.rowNames(node, col) || this.notHere(node, key, rr)) ? [] : [node])]) { const b = this.births[n]; if (b && !regNewer(rr, b)) return }
    const kept = rstate.stash?.[node]?.[key], stands = isVKey(key) && rAt >= 0 && rsheet ? this.theirs_(rstate, rsheet, col, rAt, rid) : undefined
    const x: Val = { ...(stands && (stands.v !== undefined || !kept) ? stands : (kept as Val | undefined) ?? valOf(undefined, rr, {})), r: rr }
    const value = isVKey(key) ? undefined : (theirs.value(node, key) ?? kept?.v)
    // (nor is a correction in a column that is deleted drawn)
    if (this.dead(node) || !sheet || !rleHas(sheet.rids, rid) || (this.dead(colNode(sh, col)) && !sheet.data[col])) {
      if (isVKey(key)) this.parkVal(node, col, x); else (this.stash[node] ??= {})[key] = { v: clone(value), r: clone(rr) }
      return
    }
    if (isVKey(key)) {
      if (room(sheet, col)) this.putVals(doc, sheet, col, [[rid, x]])
    } else {
      // One HALF of the override, taken from whichever side's register won —
      // which is what keeps merge(A←B) and merge(B←A) landing in the same
      // place when the two sides won opposite halves of the same cell.
      const okey = `${col}:${rid}`
      applyPatch(doc, {
        op: 'setOverrides', sheet: sh, keys: [okey],
        v: [ovMerge(sheet.cells?.[okey],
          value === undefined ? null : clone(this.inward(node, key, value)) as CellOverride, oHalf(key))],
        dropEmpty: true,
      })
    }
  }

  private mergeColumns(doc: DashDoc, sheet: TableSheet, rsheet: TableSheet | undefined, res: ApplyResult, took: (node: string) => void): void {
    for (let i = sheet.columns.length - 1; i >= 0; i--) {
      const n = colNode(sheet.id, sheet.columns[i].id)
      if (!this.dead(n)) continue
      this.stashNode(sheet.columns[i] as unknown as Record<string, unknown>, n)
      this.killColumn(doc, sheet, sheet.columns[i].id)
      res.changed = res.structure = true
    }
    if (!rsheet) return
    const myRids = rleExpand(sheet.rids)
    for (const rc of rsheet.columns) {
      if (this.dead(colNode(sheet.id, rc.id))) continue
      if (sheet.columns.some((c) => c.id === rc.id)) continue
      sheet.columns.push(clone(rc))
      took(colNode(sheet.id, rc.id))
      const rd = rsheet.data[rc.id]
      if (rd) sheet.data[rc.id] = alignColumnData(rd, rleExpand(rsheet.rids), myRids)
      res.changed = res.structure = true
    }
  }

  /**
   * Reconcile two row sequences.
   *
   * Rows only one side knows about are adopted with their values; rows dead
   * under merged liveness leave. The ORDER is a symmetric interleave (see
   * mergeOrder) rather than a winner-takes-all — which is the honest limit of
   * merging two sequences from state alone, since neither side kept the op log
   * that produced the other's order.
   */
  /** rows in the order their keys give */
  private byKey(sh: string, order: number[]): number[] {
    const prefix = rowNode(sh, 0).slice(0, -1)
    // (a sheet nobody has added a row to is in its baseline's order already)
    if (!Object.keys(this.rpos).some((k) => k.startsWith(prefix))) return order
    const key = new Map(order.map((r) => [r, this.rowKey(sh, r)]))
    return [...order].sort((x, y) => { const a = key.get(x)!, b = key.get(y)!; return a < b ? -1 : a > b ? 1 : x - y })
  }

  /** Is what they have in this cell from before its column was put in again here, which they have not heard? Then it is
   *  not in the column, as for an edit that arrives (`applyCell`, `applyRins`). */
  private beforeColumn(rstate: SyncStateJSON, node: string, key: string): boolean {
    const n = colNode(nodeSheet(node), keyCol(key)), b = this.births[n], t = rstate.births?.[n]
    if (!b || (t && cmpReg(b, t) === 0)) return false
    const r = rstate.regs?.[node]?.[key], own = !isVKey(key) || rstate.rnamed?.[node]?.includes(keyCol(key)) ? rstate.births?.[node] : undefined
    return !(r && regNewer(r, b)) && !(own && regNewer(own, b))
  }
  private mergeRows(doc: DashDoc, sheet: TableSheet, rsheet: TableSheet | undefined, rstate: SyncStateJSON, res: ApplyResult, mixed: boolean): void {
    const mine = rleExpand(sheet.rids)
    const dropped = mine.filter((rid) => this.dead(rowNode(sheet.id, rid)))
    if (dropped.length) {
      for (const rid of dropped) this.stashRow(sheet, sheet.id, rid)
      dropRowOverrides(doc, sheet, dropped)
      applyPatch(doc, { op: 'deleteRows', sheet: sheet.id, rids: dropped })
      res.changed = res.structure = true
    }
    if (!rsheet) return
    /** by key, as an edited list is: a search in one that is not lands anywhere */
    const settle = (order: number[]): void => {
      const now = rleExpand(sheet.rids)
      if (!mixed) order = this.byKey(sheet.id, order)
      if (now.length === order.length && now.every((r, i) => r === order[i])) return
      permuteRows(sheet, order)
      res.changed = res.structure = true
    }
    const live = rleExpand(sheet.rids)
    const theirs = rleExpand(rsheet.rids).filter((rid) => !this.dead(rowNode(sheet.id, rid)))
    const order = mergeOrder(live, theirs, (rid) => this.births[rowNode(sheet.id, rid)])
    // adopt rows only they have, all at once, each where the merged order has it
    const at = order.flatMap((rid, i) => (rleHas(sheet.rids, rid) ? [] : [i])), come = at.map((i) => order[i])
    if (come.length) {
      const from = new Map(rleExpand(rsheet.rids).map((rid, i) => [rid, i])), some = new Set(come)
      const gone = (rid: number, key: string): boolean => this.beforeColumn(rstate, rowNode(sheet.id, rid), key)
      for (const c of sheet.columns) {
        const cb = this.births[colNode(sheet.id, c.id)]
        if (!cb || cb[1] !== this.actor || !rsheet.data[c.id]) continue
        this.again_(sheet, c.id, cb, come.flatMap((rid): Array<[number, Val]> => (gone(rid, vKey(c.id)) ? [[rid, this.theirs_(rstate, rsheet, c.id, from.get(rid)!, rid)]] : [])))
      }
      const values = Object.fromEntries(Object.keys(sheet.data).map((col) => [col, come.map((rid) => (rsheet.data[col] && !gone(rid, vKey(col)) ? this.valShown(sheet, rid, col, this.theirs_(rstate, rsheet, col, from.get(rid)!, rid)) : null))]))
      applyPatch(doc, { op: 'insertRows', sheet: sheet.id, rids: come, at, values })
      const keys: string[] = [], v: Array<CellOverride | null> = []
      for (const [k, ov] of Object.entries(rsheet.cells ?? {})) {
        const c = k.slice(0, k.indexOf(':')), rid = Number(k.slice(c.length + 1))
        // (one in a column that is not here waits for that: `mergeCellReg`)
        if (!some.has(rid) || !sheet.columns.some((x) => x.id === c)) continue
        // (what is from before the column, which this window put in: said again, as its value is)
        const node = rowNode(sheet.id, rid), cb = this.births[colNode(sheet.id, c)]
        for (const [half, m] of [[oKey(c), 1], [oPKey(c), 2]] as const) {
          const r = rstate.regs?.[node]?.[half]
          if (r && cb && cb[1] === this.actor && gone(rid, half) && halfOf(m === 1 ? 'g' : 'p', ov)) this.late.push({ op: { a: r[1], s: 0, l: r[0], op: 'ovr', sh: sheet.id, keys: [k], v: [clone(ov)], m: [m] } as OvrOp, g: { r: cb, l: cb[0], hv: {} } })
        }
        keys.push(k)
        v.push(ovMerge(clone(ov), null, (gone(rid, oKey(c)) ? 1 : 0) | (gone(rid, oPKey(c)) ? 2 : 0)))
      }
      if (keys.length) applyPatch(doc, { op: 'setOverrides', sheet: sheet.id, keys, v, dropEmpty: true })
      res.changed = res.structure = true
    }
    // then settle the order itself
    settle(order)
  }

  // --- rows and columns of a spreadsheet (lines.ts, codec.ts) ---------------

  /** the document this call is about */
  private doc: DashDoc = { sheets: [] } as unknown as DashDoc
  private cx(lines: Lines = this.lines): Codec { return new Codec(lines, this.names()) }
  /** Which sheet has which name (docs/dash-collab.md §6.9c, rule 6): as this commit leaves them, the
   *  visible ones in tab order, then the deleted ones. */
  private asOf: SheetNames | null = null
  private names(): SheetNames {
    if (this.asOf) return this.asOf
    const by = new Map<string, Coming>(this.doc.sheets.map((s) => [s.id, { ...tableIn(s), ...this.after?.get(s.id), id: s.id, name: this.called(s), kind: s.kind }]))
    for (const s of this.coming) by.set(s.id, { ...by.get(s.id), ...s, kind: s.kind ?? by.get(s.id)?.kind })
    this.renamed?.forEach((s, i) => by.set(s.id, { ...by.get(s.id), ...s, kind: s.kind ?? by.get(s.id)?.kind, ...(s.back ? {} : { r: [later(i), ''] as Reg }) })) // (a new name is later than all there is)
    // (a deleted one that only stays because a workbook has a sheet is gone when another comes)
    const more = [...this.coming, ...this.renamed ?? []].some((s) => s.put)
    const all = [...by.values()].map((s) => ({ ...s, shown: !!s.put || !(more ? this.deleted(s.id) : this.hidden(s.id)), r: s.r ?? this.auth(shNode(s.id), 'name') }))
    if (all.length > 1) all.sort((x, y) => cmpReg(x.r, y.r) || (x.id < y.id ? -1 : 1))
    return owners(apart(all.filter((s) => s.shown)), all.filter((s) => !s.shown))
  }
  /** What somebody called a sheet, where it is shown as another name: an earlier one is called that
   *  (`apart`). Nobody writes the other name; every copy works it out. */
  private want: Record<string, string> = {}
  private called(s: Pick<Sheet, 'id' | 'name'>): string { return this.want[s.id] ?? s.name }
  /** ids that this commit names */
  private newNames: string[] = []
  /** each sheet under the name that it has now */
  private nameAll(doc: DashDoc, now: SheetNames): void {
    for (const s of doc.sheets) {
      const w = this.called(s), to = now.name(s.id) ?? w
      if (to !== w) this.want[s.id] = w; else delete this.want[s.id]
      if (s.name !== to) s.name = to
    }
  }
  /** a field of a node, as somebody wrote it */
  private putKey(id: string, node: Record<string, unknown>, k: string, v: unknown): void {
    if (k === 'name' && id[0] === 's') delete this.want[nodeSheet(id)]
    // (from or to links or choices; another kind reads nothing otherwise: `007` that stands among numbers stays when they are made stars)
    if (k === 'kind' && id[0] === 'c') this.kindOf_(id, node as Partial<Column>, { kind: v as Column['kind'] })
    writeKey(node, k, v)
  }
  /** the names this commit gives */
  private renamed: Coming[] | null = null
  /** the sheets that a merge is about to bring */
  private coming: Coming[] = []

  /**
   * Which sheet has which name is another matter than it was (`old`): one was renamed, deleted, shown,
   * put in or moved. Every formula that names one of them is worked out again from what it points to.
   * `wrote`: this commit's own cells say the names as they are now.
   */
  private rename(doc: DashDoc, old: SheetNames, wrote?: ReadonlySet<string>): void {
    const now = this.names()
    this.nameAll(doc, now)
    if (old.same!(now)) return
    for (const s of doc.sheets) { const n = old.name(s.id); if (n !== undefined && n !== now.name(s.id)) this.former.set(n.toLowerCase(), s.id) }
    const a = new Codec(this.lines, old), b = new Codec(this.lines, now), turn = turned(old, now, this.strays ??= strays(doc, old)), says = turn.says
    // (in what was written just now a name that no sheet has is one from before)
    const past = (f: unknown, self: string): boolean => typeof f === 'string' && ((f.indexOf('!') >= 0 && sheetQualifiers(f).some((q) => now.id(q.sheet) === undefined && old.id(q.sheet) !== undefined)) || (turn.tables.size > 0 && a.formerly(b, f, self)))
    const cell = (node: string, key: string, self: string, c: object): object => {
      const lost = this.lost[node]?.[key] as LostCell | undefined, mine = !!wrote?.size && wrote.has(`${node} ${key}`), r = c as Record<string, unknown>
      if (!CELL_FIELDS.some((f) => (mine ? past(r[f], self) : says(r[f]) || (turn.tables.has(self) && typeof r[f] === 'string'))) && (mine || !lost || !about(lost, self, turn.ids, turn.names))) return c
      let out = r, left: LostCell | undefined
      for (const f of CELL_FIELDS) {
        const v = r[f]
        if (typeof v !== 'string') continue
        const from = !mine || past(v, self) ? a : b, d = from.retext(b, v, self, lost?.[f])
        if (d.text !== v) out = { ...out, [f]: d.text }
        if (d.lost.length) (left ??= {})[f] = d.lost
      }
      this.note(node, key, left)
      return out
    }
    for (const s of doc.sheets) {
      const n = shNode(s.id)
      if (wrote?.has(n)) continue
      for (const key of ['validations', ...(s.kind === 'table' ? ['condfmt', 'steps', ...s.columns.flatMap((c) => (c.formula ? [formulaKey(c.id)] : []))] : [])]) {
        const v = readField(s, key), known = this.lost[n]?.[key], mine = wrote?.has(key.startsWith('formula:') ? `${colNode(s.id, key.slice(8))} formula` : `${n} ${key}`) ?? false
        if (v === undefined && known === undefined) continue
        const on = key === 'steps' ? now.from!(s.id) ?? '' : key === 'validations' ? '' : s.id
        if (known !== undefined ? mine : mine ? !JSON.stringify(v).includes('!') || !(v as unknown[]).some?.((e) => past((e as { rule?: { formula?: unknown } } | null)?.rule?.formula, s.id)) : !turn.tables.has(on) && !(key === 'validations' && Array.isArray(v) && v.some((e) => says((e as { rule?: { formula?: unknown } } | null)?.rule?.formula)))) continue
        const e = known ?? a.encProp(s.id, key, v), d = b.decProp(s.id, key, e)
        if (d.v !== v) writeField(s, key, d.v === undefined ? undefined : clone(d.v))
        this.note(n, key, d.lost ? e : undefined)
      }
      if (s.kind === 'canvas') {
        // (each formula that says one of the names, and each of which something is known about one of the sheets)
        const go = (k: string, key: string): void => { const c = s.cells[k], x = cell(n, key, s.id, c); if (x !== c) s.cells[k] = x as CanvasCell }
        const at = (c: unknown): boolean => { const r = c as Record<string, unknown>; return !!r && typeof r === 'object' && (says(r.f) || says(r.xlsxF) || says(r.hereF) || says(r.xlsxArray)) }
        const known = this.lost[n], rest: Array<[string, string]> = []
        for (const key in known) if (isCvKey(key) && about(known[key], s.id, turn.ids, turn.names)) { const k = a.addr(s.id, cvAddr(key)), c = k === null ? undefined : s.cells[k]; if (c && typeof c === 'object' && !at(c)) rest.push([k!, key]) }
        if (!turn.news) for (const k in s.cells) if (at(s.cells[k])) go(k, cvKey(a.key(s.id, k)))
        for (const [k, key] of rest) go(k, key)
      }
      if (s.kind !== 'table') continue
      for (const k in s.cells ?? {}) { const c = s.cells![k], i = k.indexOf(':'); if (c && typeof c === 'object') { const x = cell(rowNode(s.id, Number(k.slice(i + 1))), oKey(k.slice(0, i)), s.id, c); if (x !== c) s.cells![k] = x as CellOverride } }
    }
    const names = { ...doc.names }, had = doc.names
    for (const [k, d] of Object.entries(had ?? {})) {
      const key = `names.${k}`, known = this.lost[DOC_NODE]?.[key], mine = wrote?.has(`${DOC_NODE} ${key}`) ?? false
      if (!d || typeof d !== 'object' || !(mine ? past(d.ref, '') : says(d.ref) || known !== undefined)) continue
      const e = known ?? a.encName(d), x = b.decName(e)
      if (!same(x.v, d)) names[k] = x.v as NonNullable<DashDoc['names']>[string]
      this.note(DOC_NODE, key, x.lost ? e : undefined)
    }
    if (had && Object.keys(names).some((k) => names[k] !== had[k])) doc.names = names
    if (doc.names && this.lost[DOC_NODE] && !Object.keys(this.lost[DOC_NODE]).length) delete this.lost[DOC_NODE]
  }
  /** `strays` of the document as it was opened */
  private strays: ReadonlySet<string> | null = null
  /** what sheets were called here before: an older version of a sheet may say it */
  private former = new Map<string, string>()
  /** What this commit writes, for the sheets as they are: a name from before is the name of now, and
   *  a deleted sheet is `#REF!`, with what is meant remembered for when it is back (`told`). */
  private asNow(patches: Patch[]): void {
    // Only a step taken back, or an older version of a sheet that is here, says a name from before:
    // what is typed or brought in means the sheet that is called that now, or none.
    const back = this.undoing ? patches : patches.filter((p) => p.op === 'setSheet' && p.sheet && (this.births[shNode(p.id)] || this.attic[p.id] || this.doc.sheets.some((s) => s.id === p.id)))
    if (back.length < patches.length) this.nowOf(back.length ? patches.filter((p) => !back.includes(p)) : patches, patches, false)
    if (back.length) this.nowOf(back, patches, true)
  }
  private undoing: Mark | null = null
  /** what the sheets were called when somebody here began to type what they are typing */
  private typing: SheetNames | null = null
  private spent = false
  /** (what is typed after something was written begins anew) */
  types(on: boolean): void { this.typing = on ? (this.spent ? null : this.typing) ?? this.names() : null; this.spent = false }
  private nowOf(some: Patch[], patches: Patch[], older: boolean): void {
    const now = this.names(), cx = new Codec(this.lines, now)
    const off = (f: unknown, self = ''): boolean => typeof f === 'string' && (f.indexOf('[') >= 0 || !!now.columns!(self) || (f.indexOf('!') >= 0 && (OWN_WAY.test(f) || namedIn(f).some((q) => { const id = now.id(q); return id === undefined || now.name(id) !== q || (typed(q) ?? id) !== id }))))
    // (somebody is typing: the names are those there were when they began, whatever a colleague renamed since)
    const typed = (n: string): string | undefined => { const id = older ? undefined : this.typing?.id(n); return id !== undefined && now.name(id) !== undefined ? id : undefined }
    const names = (typed: (n: string) => string | undefined, typing: SheetNames | null): SheetNames => ({ id: (n) => typed(n) ?? now.id(n) ?? (older ? now.gone!(n) ?? this.former.get(n.toLowerCase()) : undefined), name: () => undefined, flat: now.flat, from: now.from, word: now.word,
      table: (w) => { const id = typing?.table!(w); return id !== undefined && now.word!(id) !== undefined ? id : now.table!(w) },
      columns: (id) => { const n = now.columns!(id), t = typing?.columns!(id); return n && t ? { ...n, at: (w) => { const c = t.at(w); return c !== undefined && n.name(c) !== undefined ? c : n.at(w) } } : n } })
    const was = names(typed, older ? null : this.typing), before = new Codec(this.lines, was)
    // (what is written along with it and was there already, the other names of the workbook, the other rules of a column, says the names of now)
    const stood = !older && this.typing ? new Codec(this.lines, names(() => undefined, null)) : null
    if (stood) this.spent = true
    const cell = <T extends object>(c: T, node: string, key: string, on: string, had?: object): T => {
      if (!c || typeof c !== 'object' || !CELL_FIELDS.some((f) => off((c as Record<string, unknown>)[f], on))) return c
      // (a step's formula that named no sheet does not mean the one that was called that in between)
      const none = looseIn(this.prior?.get(`${node} ${key}`)), by = none.length ? new Codec(this.lines, { ...was, id: (n) => now.id(n) ?? (none.includes(n) ? undefined : was.id(n)) }) : stood && had && same((c as CanvasCell).f, (had as CanvasCell).f) ? stood : before
      const d = by.recell(cx, c, on, undefined, ofCell(node, key))
      if (d.lost && node) {
        // (and what was gone in it already)
        // (the step says nothing of it: what is known now, when the text is what that comes to)
        const at = `${node} ${key}`, here = this.lost[node]?.[key] as LostCell | undefined
        const fits = here && this.prior && !this.prior.has(at) && !this.sure.has(node) && same(cx.decCell(cx.encCell(c, on, here, ofCell(node, key)), on, ofCell(node, key)).cell, c)
        const had = (fits ? here : this.prior?.get(at)) as LostCell | undefined
        for (const f of CELL_FIELDS) { const l = d.lost[f], h = had?.[f]; if (h) d.lost[f] = [...h.filter(([i]) => !l?.some(([j]) => i === j)), ...l ?? []].sort((x, y) => x[0] - y[0]) }
        this.asked(node, key, d.lost)
      }
      return d.cell
    }
    some.forEach((p, k) => {
      const i = some.length === patches.length ? k : patches.indexOf(p)
      const prop = (sh: string, k: string, v: unknown): unknown => {
        if (v === undefined || !['validations', 'condfmt', 'steps', 'formula:'].includes(fieldOf(k))) return v
        const e = stood ? mixed(before.encProp(sh, k, v), stood.encProp(sh, k, v), v, p.op === 'setSheet' ? v : readField(this.doc.sheets.find((s) => s.id === sh) ?? {}, k)) : before.encProp(sh, k, v), d = cx.decProp(sh, k, e)
        if (d.lost && !same(d.v, v)) this.asked(shNode(sh), k, e)
        return d.v
      }
      if (p.op === 'setColumn' && typeof p.patch.formula === 'string') patches[i] = { ...p, patch: { ...p.patch, formula: prop(p.sheet, formulaKey(p.col), p.patch.formula) } }
      else if (p.op === 'addColumn' && typeof p.column.formula === 'string') patches[i] = { ...p, column: { ...p.column, formula: prop(p.sheet, formulaKey(p.column.id), p.column.formula) as string } }
      else if (p.op === 'setSheetProps' && !('name' in p.props)) patches[i] = { ...p, props: Object.fromEntries(Object.entries(p.props).map(([k, v]) => [k, prop(p.sheet, k, v)])) }
      else if (p.op === 'setCanvasCells') { const n = shNode(p.sheet); for (const [k, c] of Object.entries(p.cells)) if (c) { const x = cell(c, n, cvKey(cx.key(p.sheet, k)), p.sheet, stood ? canvasOf(this.doc, p.sheet)?.cells[k] : undefined); if (x !== c) (patches[i] as typeof p).cells = { ...(patches[i] as typeof p).cells, [k]: x } } }
      else if (p.op === 'setOverrides') (patches[i] as typeof p).v = p.v.map((c, j) => (c ? cell(c, rowNode(p.sheet, Number(p.keys[j].slice(p.keys[j].indexOf(':') + 1))), oKey(p.keys[j].slice(0, p.keys[j].indexOf(':'))), p.sheet, stood ? tableOf(this.doc, p.sheet)?.cells?.[p.keys[j]] : undefined) : c))
      else if (p.op === 'setSheet' && p.sheet && !(p as { und?: boolean }).und) {
        // (its rules and calculated columns, spelled as everybody else will have them)
        const sheet = { ...p.sheet, ...(p.sheet.kind === 'table' ? { columns: p.sheet.columns.map((c) => (typeof c.formula === 'string' ? { ...c, formula: prop(p.id, formulaKey(c.id), c.formula) as string } : c)) } : {}) } as Sheet
        for (const k of ['validations', 'condfmt', 'steps']) { const v = readField(p.sheet, k); if (v !== undefined) writeField(sheet, k, prop(p.id, k, v)) }
        if (!same(sheet, p.sheet)) p.sheet = sheet
        if (!('cells' in p.sheet) || !p.sheet.cells) return
        const cells = p.sheet.cells as Record<string, object>, next: Record<string, object> = {}
        const l = p.sheet.kind === 'canvas' ? new Codec(this.lines.having(p.id, readLines((p.sheet as CanvasSheet).lines) ?? {}), now) : null
        const at = (k: string): [string, string] => (l ? [shNode(p.id), cvKey(l.key(p.id, k))] : [rowNode(p.id, Number(k.slice(k.indexOf(':') + 1))), oKey(k.slice(0, k.indexOf(':')))])
        let any = false
        for (const k in cells) { next[k] = cell(cells[k], ...at(k), p.id, cells[k]); any ||= next[k] !== cells[k] }
        if (any) p.sheet = { ...p.sheet, cells: next } as Sheet
      } else if (p.op === 'setDocProps' && p.props.names && typeof p.props.names === 'object') {
        const names = Object.entries(p.props.names as Record<string, DefinedName>).map(([k, d]) => {
          if (!d || typeof d !== 'object' || !off(d.ref)) return [k, d]
          const e = (stood && same(d, this.doc.names?.[k]) ? stood : before).encName(d), x = cx.decName(e)
          if (x.lost) this.asked(DOC_NODE, `names.${k}`, this.plainly(DOC_NODE, e))
          return [k, x.v]
        })
        patches[i] = { ...p, props: { ...p.props, names: Object.fromEntries(names) } }
      } else if (p.op !== 'shiftCanvas') patches[i] = inFormulas(p, (f) => (off(f) ? respelled(f, was, now) : f))
    })
  }
  /** A step's formulas say what the sheets were called when it was made (`then`: after it). */
  private renameStep(doc: DashDoc, patches: Patch[], m: Mark): Patch[] {
    const then = m.names
    if (!then) return patches
    const own = new Map(patches.filter(isName).map((p) => [p.sheet, p.props.name as string])) // the step gives these back
    const back = new Map(patches.flatMap((p) => (p.op === 'setSheet' && p.sheet ? [[p.id, p.sheet.name] as const] : [])))
    const goes = new Set(patches.flatMap((p) => (p.op === 'setSheet' && !p.sheet ? [p.id] : [])))
    const table = (l: Array<Named & { hidden: boolean }>): SheetNames => {
      const all = l.filter((s) => !goes.has(s.id)).map((s) => ({ ...s, name: own.get(s.id) ?? s.name }))
      return owners(all.filter((s) => !s.hidden || back.has(s.id)), all.filter((s) => s.hidden && !back.has(s.id)))
    }
    // (its datasets too, with the columns they had, and those that it puts back)
    const put = new Map(patches.flatMap((p) => (p.op === 'setSheet' && p.sheet ? [[p.id, p.sheet] as const] : [])))
    const cols = m.tables ?? new Map<string, Pick<Named, 'columns' | 'tableName'>>(), had = { sheets: [...cols].map(([id, c]) => ({ id, kind: 'table', ...c })) } as unknown as DashDoc, given = columnsAfter(had, patches)
    const l: Array<Named & { hidden: boolean }> = then.map(([id, name, hidden]) => ({ ...(put.has(id) ? { kind: put.get(id)!.kind, ...tableIn(put.get(id)!) } : cols.has(id) ? { kind: 'table', ...cols.get(id), ...given?.get(id) } : {}), id, name: back.get(id) ?? name, hidden: !!hidden }))
    for (const [id, name] of back) if (!l.some((s) => s.id === id)) l.push({ kind: put.get(id)!.kind, ...tableIn(put.get(id)!), id, name, hidden: false })
    // …and they are to say what the sheets will be called after this one, "(2)" and all
    const was = table(l), renamed = this.renamed
    this.renamed = this.naming(patches.filter((p) => !goes.has((p as { id?: string }).id ?? '')), this.attic)
    this.after = columnsAfter(doc, patches)
    const after = this.names(), now: SheetNames = { ...after, name: (id) => (goes.has(id) ? undefined : after.name(id)) }
    this.renamed = renamed
    this.after = null
    if (turned(was, after, new Set()).tables.size) patches = this.reworded(patches, m, was, { ...was, table: after.table, word: after.word, columns: after.columns, from: after.from })
    if ([...was.all!.values()].every(([id, name]) => name === undefined || now.name(id) === name)) return patches
    return patches.map((p) => inFormulas(p, (f) => respelled(f, was, now)))
  }
  /** …with its datasets and columns under the names of now; a column that is gone is remembered (`asked`) */
  private reworded(patches: Patch[], m: Mark, was: SheetNames, now: SheetNames): Patch[] {
    const V = m.of === this ? this.linesAt(m.n) : this.lines, a = new Codec(V, was), b = new Codec(V, now)
    const cell = <T,>(c: T, self: string, node: string, key: string): T => {
      if (!c || typeof c !== 'object') return c
      let out = c as Record<string, unknown>, left: LostCell | undefined
      const had = this.prior?.get(`${node} ${key}`) as LostCell | undefined
      for (const f of CELL_FIELDS) {
        const v = out[f]
        if (typeof v !== 'string') continue
        const d = a.retext(b, v, self, undefined, false, undefined, true)
        if (d.text !== v) out = { ...out, [f]: d.text }
        const l = [...(had?.[f] ?? []).filter(([i]) => !d.lost.some(([j]) => i === j)), ...d.lost].sort((x, y) => x[0] - y[0])
        if (l.length) (left ??= {})[f] = l
      }
      if (left && out !== c) this.asked(node, key, left)
      return out as T
    }
    const over = (k: string, c: unknown, sh: string): unknown => cell(c, sh, rowNode(sh, Number(k.slice(k.indexOf(':') + 1))), oKey(k.slice(0, k.indexOf(':'))))
    const all = <T,>(o: Record<string, T> | undefined, f: (k: string, v: T) => unknown): Record<string, T> => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, f(k, v)])) as Record<string, T>
    const prop = (sh: string, k: string, v: unknown): unknown => {
      if (v === undefined || this.kindOf(shNode(sh), k) !== 'prop' || !['validations', 'condfmt', 'steps', 'formula:'].includes(fieldOf(k))) return v
      const e = a.encProp(sh, k, v), d = b.decProp(sh, k, e)
      if (d.lost && !same(d.v, v)) this.asked(shNode(sh), k, e)
      return d.v
    }
    const formula = <T extends { formula?: unknown }>(sh: string, id: string, c: T): T => (typeof c.formula === 'string' ? { ...c, formula: prop(sh, formulaKey(id), c.formula) } : c)
    return patches.map((p): Patch => {
      switch (p.op) {
        case 'setCanvasCells': return { ...p, cells: all(p.cells, (k, c) => cell(c, p.sheet, shNode(p.sheet), cvKey(a.key(p.sheet, k)))) }
        case 'shiftCanvas': return p.restore ? { ...p, restore: all(p.restore, (k, c) => cell(c, p.sheet, shNode(p.sheet), cvKey(a.key(p.sheet, k)))) } : p
        case 'setOverrides': return { ...p, v: p.v.map((c, i) => over(p.keys[i], c, p.sheet) as CellOverride) }
        case 'insertRows': return p.overrides ? { ...p, overrides: all(p.overrides, (k, c) => over(k, c, p.sheet)) } : p
        case 'addColumn': return { ...p, column: formula(p.sheet, p.column.id, p.column), ...(p.overrides ? { overrides: all(p.overrides, (k, c) => over(k, c, p.sheet)) } : {}) }
        case 'setColumn': return { ...p, patch: formula(p.sheet, p.col, p.patch) }
        case 'setSheetProps': return { ...p, props: all(p.props, (k, v) => prop(p.sheet, k, v)) }
        case 'setDocProps': return p.props.names && typeof p.props.names === 'object' ? { ...p, props: { ...p.props, names: all(p.props.names as Record<string, unknown>, (_k, d) => b.decName(a.encName(d)).v) } } : p
        case 'setSheet': {
          if (!p.sheet || (p as { und?: boolean }).und) return p
          const t = p.sheet as unknown as Record<string, unknown>, next = all(t, (k, v) => prop(p.id, k, v))
          if (p.sheet.kind === 'canvas') next.cells = all(p.sheet.cells, (k, c) => cell(c, p.id, '', k))
          else if (p.sheet.kind === 'table') { next.columns = p.sheet.columns.map((c) => formula(p.id, c.id, c)); if (p.sheet.cells) next.cells = all(p.sheet.cells, (k, c) => cell(c, p.id, '', k)) }
          return { ...p, sheet: next as unknown as Sheet }
        }
        default: return p
      }
    })
  }
  /** every block there is, whatever sheet it is on */
  private blocks = new Set<string>()

  /** everything done to the lines, from `first` on: what an undo step's addresses meant is
   *  worked out from it (`remap`), and only when somebody else has moved something since */
  private first = new Lines()
  private done: Array<{ sh: string; ax: AxisName; s: LineStep }> = []
  /** how many of those were done when the last one by somebody else was */
  private others = 0
  private begin(l: Lines): void {
    this.lamport = heard(l.clock, this.lamport) // what is done next is later than all of it
    this.lines = this.first = l
    this.marks_ = []
    this.done = []
    this.others = 0
    for (const s of l.sheets()) for (const ax of ['row', 'col'] as const) for (const b of l.of(s, ax).blocks.keys()) this.blocks.add(b)
  }
  /** What the sheets of a document say of their own lines. It replaces what was known: the
   *  addresses in it are by these. */
  readLinesOf(doc: DashDoc, all = false): void { this.whole(doc, () => this.readLinesAll(doc, all)) }
  /** For the file: what formulas point to where their text does not say it. */
  refs(doc: DashDoc): unknown {
    const lost = this.toJSON().lost ?? {} // (nothing of a deleted sheet)
    return Object.keys(lost).length ? this.whole(doc, () => this.refsOf(lost)) : undefined
  }
  private refsOf(lost: NonNullable<SyncStateJSON['lost']>): unknown {
    const out: Record<string, Array<[string, unknown, string]>> = {}, cx = this.cx()
    for (const [node, list] of Object.entries(lost)) out[node] = list.flatMap(([k, v]) => pieces(k, v).map(([r, x]): [string, unknown, string] => [r, x, this.beside(node, r, cx)]))
    return out
  }
  /** The text that stands beside what is known of a place, in short; of a run, of all of it. */
  private beside(node: string, run: string, cx: Codec): string {
    const kind = this.kindOf(node, run), self = this.self(node), doc = this.doc, s = doc.sheets.find((x) => x.id === self)
    if (kind === 'name') return textHash(JSON.stringify(doc.names?.[run.slice('names.'.length)]))
    if (kind !== 'cell') return textHash(JSON.stringify(bare(run, s && readField(s, run))))
    const cells = (s as { cells?: Record<string, object> } | undefined)?.cells
    return textHash((keysOf(run) ?? []).map((k) => {
      const at = node[0] === 'r' ? `${keyCol(k)}:${nodeTail(node)}` : s ? cx.addr(self, cvAddr(k)) : null, c = (at === null ? undefined : cells?.[at]) as Record<string, unknown> | undefined
      return JSON.stringify(CELL_FIELDS.map((f) => c?.[f] ?? 0))
    }).join())
  }
  /**
   * What a file says of that, and what is known here: each only as far as the text beside it is the
   * one it gives. If it is not, somebody wrote there who does not know of it, and the text stands.
   */
  private readRefs(doc: DashDoc): void {
    const j = doc.refs
    delete doc.refs
    if (j === undefined && !Object.keys(this.known).length) return
    this.unread = this.lookThrough(doc, j)
    this.unreadOf = doc
  }
  private *lookThrough(doc: DashDoc, j: unknown): Generator<void> {
    const list = (v: unknown): v is Record<string, Array<[string, unknown, unknown?]>> => !!v && typeof v === 'object' && !Array.isArray(v) && !hasUnsafeKeys(v)
      && Object.values(v).every((l) => Array.isArray(l) && l.length <= 200_000 && l.every((e) => Array.isArray(e) && typeof e[0] === 'string' && e[0].length < 400))
    const cx = this.cx(), was = this.known, by = new Map(doc.sheets.map((s) => [s.id, s]))
    const right = (node: string, key: string, lost: unknown): boolean => {
      const kind = this.kindOf(node, key), self = this.self(node), s = by.get(self)
      try {
        if (kind === 'cell') {
          const cells = (s as { cells?: Record<string, object> } | undefined)?.cells, at = node[0] === 'r' ? `${keyCol(key)}:${nodeTail(node)}` : s ? cx.addr(self, cvAddr(key)) : null, c = at === null ? undefined : cells?.[at]
          if (!c || typeof c !== 'object' || !lostCell(lost)) return false
          const d = cx.recell(cx, c, self, lost, ofCell(node, key))
          return !!d.lost && d.cell === c && JSON.stringify(d.lost) === JSON.stringify(lost)
        }
        if (kind === 'name') { const d = doc.names?.[key.slice('names.'.length)]; return !!d && same(cx.decName(lost).v, d) }
        return kind === 'prop' && !!s && same(cx.decProp(self, key, lost).v ?? null, bare(key, readField(s, key)) ?? null)
      } catch { return false } // (a file may say anything there)
    }
    this.known = {}
    const take = (node: string, key: string, v: unknown): void => { (this.known[node] ??= {})[key] = v; if (isLoose(v)) this.loose.add(`${node} ${key}`) }
    let left = 1_000_000
    if (list(j)) for (const [node, l] of Object.entries(j)) for (const [k, v, h] of l) {
      // Of a run in which somebody has changed one, nothing is known of any. In one that is as it was,
      // what is said of its first cell is right for the others: they are the same thing further down.
      let known: [string, unknown][] = []
      try { if (left > 0 && keysOf(k) && h === this.beside(node, k, cx)) known = Object.entries(unpackLost({ [node]: [[k, v]] })[node] ?? {}) } catch { /* the same */ }
      left -= known.length
      const all = !!known.length && right(node, ...known[0])
      known.forEach(([key, x], i) => { if (all || (i && right(node, key, x))) take(node, key, x) })
      yield
    }
    // (what the state says and the document does not: each by itself)
    for (const [node, keys] of Object.entries(was)) for (const key in keys) if (this.known[node]?.[key] === undefined && right(node, key, keys[key])) take(node, key, keys[key])
    for (const [node, keys] of Object.entries(this.lost)) if (!Object.keys(keys).length) delete this.lost[node]
  }
  private readLinesAll(doc: DashDoc, all: boolean): void {
    let l = this.lines
    for (const s of doc.sheets) {
      if (s.kind !== 'canvas') continue
      const j = s.lines === undefined ? null : readLines(s.lines)
      if (s.lines !== undefined && !j) delete s.lines
      if (j || (all && l.moved(s.id))) l = l.having(s.id, j ?? {})
    }
    this.begin(l)
    this.readRefs(doc)
  }
  /** this state takes the place of another, beside the document that one had */
  /** What of this copy's sheets is deleted in the state that takes its place, and is not in it: with this state, as long as
   *  the document is still this one's. */
  leaving(next: DashSync, doc: DashDoc): { doc: DashDoc; state: SyncStateJSON } | null {
    const sheets = [...this.doc.sheets, ...Object.values(this.attic)].filter((s) => !next.attic[s.id] && !this.own.has(s.id) && (next.deleted(s.id) || next.missing.includes(s.id)) && !doc.sheets.some((x) => x.id === s.id)) // (or it was shown again, and that state has nothing of it: then this copy may be the only one that has)
    return sheets.length ? clone({ doc: { ...this.doc, names: undefined, sheets: [...this.doc.sheets, ...Object.values(this.attic)] } as unknown as DashDoc, state: { ...this.toJSON(true), less: sheets.map((s) => s.id) } as SyncStateJSON }) : null
  }
  /** Of what is missing in the state that takes this one's place, what this one has: it was known here, and is asked of nobody else. As long as the document is still this one's. */
  answers(next: DashSync): Given[] { return this.give(Object.entries(next.gaps).flatMap(([n, m]) => Object.entries(m).filter(([k, r]) => { const x = this.reg(n, k); return !!x && cmpReg(x, r) === 0 }).map(([k, r]) => [n, k, r]))) }
  /** `kept`: what `leaving` said; `known`: what `answers` said */
  succeed(was: DashSync, doc: DashDoc, kept: ReturnType<DashSync['leaving']> = null, known: Given[] = []): void {
    this.onLines = was.onLines
    this.onTaken = was.onTaken
    this.onSeats = was.onSeats
    this.onOutsorted = was.onOutsorted
    this.onKept = was.onKept
    this.onRefused = was.onRefused
    this.typing = was.typing
    // (what was typed here a moment ago is still told when somebody deletes it)
    this.typed = was.typed; this.typedAs = was.typedAs
    this.over = was.over
    this.under = was.under
    for (const [k, l] of was.outdone) this.outdone.set(k, Math.max(l, this.outdone.get(k) ?? 0))
    this.heardMoves = was.heardMoves
    this.turned = was.turned
    for (const o of this.mvs) if (!this.heardMoves.has(moveId(o)) && o.s <= (was.vv[o.a] ?? 0)) this.heardMoves.set(moveId(o), { seq: 0, l: -1 })
    this.echo = was.echo
    for (const [k, x] of was.aged) if (!this.aged.has(k)) this.aged.set(k, x)
    this.was_ = was.was_
    this.beneath = was.beneath
    this.mine = was.mine
    this.selves = was.selves
    this.look = this.mine.size > 0
    for (const [n, e] of was.knew) if (!this.knew.get(n) || regNewer(e.r, this.knew.get(n)!.r)) this.knew.set(n, e)
    this.withdrawn.join(was.withdrawn)
    for (const [a, l] of Object.entries(was.upTo)) if (l > (this.upTo[a] ?? 0)) this.upTo[a] = l
    this.sweep = this.withdrawn.size > 0
    this.wasSize = was.wasSize
    this.again = was.again
    this.putIn = was.putIn
    // The sheets that are deleted come with nobody's state: this window's undo needs them as it had them.
    const news = Object.entries(this.vv).some(([a, n]) => a !== this.actor && n > (was.vv[a] ?? 0))
    this.doc = doc
    // (their formulas say places as they were there: here others may have moved since)
    // (…and the datasets among them are not here yet: without their columns a formula of their own would point to nothing, `#REF!`, in this copy alone)
    this.coming = (kept?.doc.sheets ?? []).filter((s) => kept!.state.less?.includes(s.id) && !doc.sheets.some((x) => x.id === s.id)).map((s) => ({ ...tableIn(s), id: s.id, name: s.name, kind: s.kind }))
    const from = kept && new Theirs(kept.doc, kept.state), there = from?.inFrameOf(this, this.names())
    this.coming = []
    for (const id of kept?.state.less ?? []) {
      const sheet = there?.sheets.find((s) => s.id === id)
      if (!from || !sheet) continue
      this.attic[id] = sheet
      from.takeSheet(this, id)
      if (news || was.thin.has(id)) this.thin.add(id); else this.thin.delete(id)
      // As it was: this state has made the edits of this window again on a sheet that was not there, and noted them as waiting or as deleted.
      for (const f of INSIDE) {
        const its = parted(f, was[f] as Record<string, unknown>, (sh) => sh === id).inside, to = parted(f, this[f] as Record<string, unknown>, (sh) => sh === id).rest
        for (const [n, x] of Object.entries(its)) to[n] = to[n] === undefined ? x : [...to[n] as Op[], ...x as Op[]] // (both only of edits that wait)
        ;(this as unknown as Record<Inside, unknown>)[f] = to
      }
      // (where the sheet itself stands, when the state that takes over has never heard of it: its insert was in no file any more)
      if (was.pos[shNode(id)]) this.pos[shNode(id)] ??= was.pos[shNode(id)]
      if (was.base[id]) this.base[id] ??= was.base[id]
      if (was.born[id]) this.born[id] ??= was.born[id]
    }
    // (what was cut there and pasted: an undo follows it)
    const moves = kept ? was.mvs.filter((o) => o.s <= (this.vv[o.a] ?? 0) && !this.mvs.some((x) => x.a === o.a && x.s === o.s)) : []
    if (moves.length) this.mvs = [...moves, ...this.mvs].sort((x, y) => cmpReg([x.l, x.a], [y.l, y.a])).slice(-MOVES_KEPT)
    // …and what was written in lines that are deleted, on sheets that are there
    const res: ApplyResult = { changed: false, structure: false }
    this.whole(doc, () => {
      const placing = new Map<string, Placing>()
      for (const [n, st] of Object.entries(was.stash)) for (const [k, e] of Object.entries(st)) {
        const g = this.gaps[n]?.[k], r = this.reg(n, k), sh = nodeSheet(n)
        if (e.v === undefined || e.v === null || this.stash[n]?.[k] || was.own.get(`${n} ${k}`) === e || (r && !regNewer(e.r, r)) || (!g && e.r[0] > 0) || !doc.sheets.some((x) => x.id === sh)) continue
        if (n[0] === 's' && isCvKey(k)) { const b = placing.get(sh) ?? this.placing(doc, sh); placing.set(sh, b); if (b.sheet) this.place(b, k, e.v, e.r, 'lost') } else if (e.r[0] > 0) { const o = opOf(n, k, e.v, e.r, e); if (o) this.giveCells(doc, [o], res) }
        if (g && !regNewer(g, e.r)) delete this.gaps[n][k]
      }
      for (const b of placing.values()) this.write(doc, b, res)
      this.finish(doc)
    })
    if (known.length) { for (const [n, k, r] of known) if (this.gaps[n]?.[k]) this.wanted.set(`${n}\u0000${k}`, { n, k, r, mine: false }); this.receive(doc, known) }
    for (const [at, v] of was.past) this.past.set(at, v)
    for (const [at, w] of was.wanted) if (w.mine && this.gaps[w.n]?.[w.k]) this.wanted.set(at, w)
    this.gapsDue = true
    // What this window keeps back (`keepBack`) nobody else has, so it is in no state that comes from them.
    for (const [k, v] of was.own) {
      const i = k.indexOf(' '), n = i < 0 ? shNode(k) : k.slice(0, i)
      if (i < 0) {
        if (this.births[n] || this.attic[k] || !was.attic[k] || doc.sheets.some((s) => s.id === k)) continue
        this.attic[k] = was.attic[k]
        const rows = rowNode(k, 0).slice(0, -1)
        for (const f of ['stash', 'lost', 'tombs', 'births', 'pos'] as const) for (const [node, x] of Object.entries(was[f])) if (node === n || node.startsWith(rows)) (this[f] as Record<string, unknown>)[node] ??= x
      } else if (!this.reg(n, k.slice(i + 1)) && was.stash[n]?.[k.slice(i + 1)] === v) (this.stash[n] ??= {})[k.slice(i + 1)] ??= was.stash[n][k.slice(i + 1)]
      else continue
      this.own.set(k, v)
    }
    this.stale = true
    // (an edit that was taken along may have waited for a row that the room's state knows)
    this.whole(doc, () => { const now: ApplyResult = { changed: false, structure: false }; for (const n of Object.keys(this.pending)) if (n[0] === 'l' && this.blocks.has(n.slice(2))) this.drainPending(doc, n, now); this.drainLines(doc, now); this.writeLines(doc) })
    this.checkGaps(doc)
  }
  private stale = false
  /** …and puts down there what is known now */
  private writeLines(doc: DashDoc): void {
    if (!this.stale) return
    this.stale = false
    for (const s of doc.sheets) {
      if (s.kind !== 'canvas') continue
      if (this.lines.moved(s.id)) s.lines = this.lines.sheetJSON(s.id); else delete s.lines
    }
  }

  private put(sh: string, ax: AxisName, s: LineStep, remote = true): void {
    this.lines = stepped(this.lines, sh, ax, s)
    this.stale = true
    if ('block' in s) this.blocks.add(s.block.id)
    if ('blocks' in s) for (const b of s.blocks) this.blocks.add(b.id)
    this.done.push({ sh, ax, s })
    if (remote) this.others = this.done.length
  }

  /** Called with every insert or delete made on screen; `own`: by this person. */
  onLines?: (s: { sheet: string; axis: AxisName; at: number; count: number }, own: boolean) => void
  /** …and with what this person typed not long ago in a line, or a sheet, that is deleted */
  /** (`cells`, of a type: where they were typed; some may come back with the other's next edits, `notThere`) */
  onTaken?: (s: { sheet: string; axis: AxisName | 'sheet' | 'range' | 'type'; at: number; said: string[]; retyped?: true; cells?: Array<{ col: string; rid: number }> }) => void
  /** cells written here, and when */
  private typed = new Map<string, number>()
  /** …and by which edit of this session */
  private typedAs = new Map<string, number>()

  // Values, by what register they are under.
  private self(node: string): string { return node === DOC_NODE ? '' : nodeSheet(node) }
  private kindOf(node: string, key: string): 'cell' | 'prop' | 'name' | null {
    [node, key] = spot(node, key)
    if (node === DOC_NODE) return key.startsWith('names.') ? 'name' : null
    if (node[0] === 'r') return key[1] === NS && (key[0] === 'o' || key[0] === 'q') ? 'cell' : null
    if (node[0] !== 's') return null
    return key[1] === NS ? (key[0] === 'g' || key[0] === 'p' ? 'cell' : null) : SHEET_FIELDS[fieldOf(key)] === 'address' ? 'prop' : null
  }
  /** Something in identities, for the document. Notes what it cannot say in full. */
  private inward(node: string, key: string, v: unknown): unknown { return this.inFrame(node, key, v) }
  private inFrame(node: string, key: string, v: unknown): unknown {
    [node, key] = spot(node, key)
    const kind = this.kindOf(node, key)
    if (!kind) return v
    // the formatting half of a cell carries a whole one, of which only that half is used
    const says = key[0] !== 'p' && key[0] !== 'q' || key[1] !== NS
    if (v === null || v === undefined || !holds(v, key)) { if (says) this.note(node, key, undefined); return v }
    const cx = this.cx()
    if (kind === 'cell') {
      const d = cx.decCell(v as object, this.self(node), ofCell(node, key))
      if (says) this.note(node, key, d.lost)
      return d.cell
    }
    const gone: LineRun[] = [], d = kind === 'name' ? cx.decName(v) : cx.decProp(this.self(node), key, v, gone)
    this.hideGone(this.self(node), key, gone, this.reg(node, key) ?? [0, ''])
    this.note(node, key, d.lost ? clone(v) : undefined)
    return d.v
  }
  /** Something in the document at this place, in identities, with what is known of it. */
  private kept(node: string, key: string, v: unknown): unknown {
    [node, key] = spot(node, key)
    const kind = this.kindOf(node, key)
    if (!kind || v === null || v === undefined || !holds(v, key)) return v
    const lost = this.lost[node]?.[key[1] === NS && key[0] === 'p' ? cvKey(key.slice(2)) : key[1] === NS && key[0] === 'q' ? oKey(key.slice(2)) : key]
    if (kind === 'cell') return this.cx().encCell(v as object, this.self(node), lost as LostCell | undefined, ofCell(node, key))
    return lost !== undefined ? withHidden(key, clone(lost), kind === 'prop' ? this.cx().encProp(this.self(node), key, v) : undefined) : kind === 'name' ? this.cx().encName(v) : this.cx().encProp(this.self(node), key, v)
  }
  plainly(node: string, lost: unknown): unknown {
    if (node !== DOC_NODE || !lost || typeof (lost as { ref?: unknown }).ref !== 'string') return lost
    const l = lost as { ref: string; xlsx?: { now?: unknown; was?: unknown } }, cx = this.cx(), f = (v: unknown): unknown => (typeof v === 'string' ? cx.spelled(v, '') : v)
    return { ...l, ref: f(l.ref), ...(l.xlsx ? { xlsx: { ...l.xlsx, now: f(l.xlsx.now), was: f(l.xlsx.was) } } : {}) }
  }
  private note(node: string, key: string, lost: unknown): void {
    [node, key] = spot(node, key)
    lost = this.plainly(node, bare(key, lost))
    const had = this.lost[node]?.[key]
    if (had !== undefined) this.asked(node, key, had)
    if (lost !== undefined && isLoose(lost)) this.loose.add(`${node} ${key}`)
    if (lost !== undefined) (this.lost[node] ??= {})[key] = lost
    else if (had !== undefined) { delete this.lost[node][key] }
  }
  /**
   * What THIS person writes, in identities. A delete may have cut the text short, here
   * and now or before the edit that an undo takes back: if what is written is just what
   * is left of something known of this place, that is what is meant.
   */
  private told(cx: Codec, node: string, key: string, v: unknown, self: string): unknown {
    [node, key] = spot(node, key)
    const kind = this.kindOf(node, key)
    if (!kind || v === null || (v === undefined ? kind !== 'prop' : !holds(v, key))) return v
    const at = key[1] === NS && key[0] === 'p' ? cvKey(key.slice(2)) : key[1] === NS && key[0] === 'q' ? oKey(key.slice(2)) : key
    const was = this.prior?.get(`${node} ${at}`)
    const known = was === undefined && this.prior && (this.prior.has(`${node} ${at}`) || this.sure.has(node)) ? [] : [was, this.lost[node]?.[at], ...(this.oldLost.get(`${node} ${at}`) ?? []).slice().reverse()].filter((x) => x !== undefined && (x === was || !cx.binds(x, key === 'steps' ? cx.names.from!(self) ?? '' : self))) // (of a name that a sheet, or a column, has now, that one is meant)
    if (kind === 'cell') {
      const own = ofCell(node, key), plain = cx.encCell(v as object, self, undefined, own)
      if (was !== undefined) { // what the step's text means, for certain
        const e = cx.encCell(v as object, self, was as LostCell, own), d = cx.decCell(e, self, own)
        if (!same(d.cell, v)) this.healed.set(`${node} ${at}`, was)
        return e
      }
      // (a new formula in a cell where one said a row that is the cell's own by now: only the same text still means that row)
      const here = own === undefined ? null : this.cx().addr(self, own), is = here === null ? undefined : canvasOf(this.doc, self)?.cells[here], now = this.lost[node]?.[at]
      for (const kept of known) {
        const same_ = kept === now && !!is && CELL_FIELDS.every((f) => (is as unknown as Record<string, unknown>)[f] === (v as Record<string, unknown>)[f]), k = same_ || own === undefined ? kept : cx.unlike(kept as LostCell, self, own)
        if (k === undefined) continue
        const e = cx.encCell(v as object, self, k as LostCell, own), d = cx.decCell(e, self, own)
        if (d.lost && JSON.stringify(d.lost) === JSON.stringify(k) && same(d.cell, v)) return e
      }
      return plain
    }
    // (nothing: of a field that went with the rows it was about, or one that is taken off)
    if (v === undefined) {
      for (const k of known) { if (k === OFF) return v; if (cx.decProp(self, key, k).v === undefined) return clone(k) }
      if (known.length) this.asked(node, at, OFF) // (from here on nothing is what was meant)
      return v
    }
    for (const k of known) if (k !== OFF && same((kind === 'name' ? cx.decName(k) : cx.decProp(self, key, k)).v, bare(key, v))) return withHidden(key, clone(k), cx.encProp(self, key, v))
    return kind === 'name' ? cx.encName(v) : cx.encProp(self, key, v)
  }

  /** A spreadsheet as it goes out, with what belongs in lines of it that are deleted here (`reframe`). */
  private withGone(id: string, node: Record<string, unknown>, at: Reg): void {
    const cells = { ...node.cells as Record<string, CanvasCell> }, sizes = { w: { ...node.cols as Record<string, number> }, h: { ...node.rows as Record<string, number> } }
    for (const [k, e] of Object.entries(this.stash[shNode(id)] ?? {})) {
      if (!isCvKey(k) || cmpReg(e.r, at) !== 0 || this.own.get(`${shNode(id)} ${k}`) === e) continue
      const a = cvAddr(k)
      if (k[0] === 'w' || k[0] === 'h') sizes[k[0]][a] = e.v as number
      else { const c = cvMerge(cells[a], clone(e.v) as CanvasCell, k[0] === 'g' ? 1 : 2); if (c) cells[a] = c }
    }
    node.cells = cells
    for (const [f, w] of [['cols', 'w'], ['rows', 'h']] as const) if (Object.keys(sizes[w]).length) node[f] = sizes[w]
  }
  /** An outline as it goes out, with the hidden lines that are deleted: they come back so. */
  private andGone(sh: string, ax: AxisName, v: unknown, at: Reg): unknown {
    const since = this.hidWas[ax].get(sh) ?? this.hidSince(shNode(sh), ax), dead = [...this.hid.of(sh, ax).words()].filter((w) => w.on && !older(w.at[0], w.at[1], since)).flatMap((w) => this.lines.of(sh, ax).gone(w.id, w.n))
    if (!dead.length) return v
    this.hideGone(sh, OUTLINE[ax], dead, at)
    const f = v as { hidden?: unknown[] } | null | undefined
    return { ...f, hidden: [...f?.hidden ?? [], ...dead.map(([i, k]) => { const [src, n] = splitId(i); return [i, lineId(src, n + k - 1)] })] }
  }
  /** An op of this copy's, as it goes out: addresses as identities. */
  private outward(o: Op): Op {
    const cx = this.cx()
    const say = (node: string, key: string, v: unknown, writes = true): unknown => {
      [node, key] = spot(node, key)
      const e = this.told(cx, node, key, v, this.self(node))
      if (writes) {
        if (!this.priors.has(`${node} ${key}`)) this.priors.set(`${node} ${key}`, this.lost[node]?.[key])
        const kind = this.kindOf(node, key)
        const healed = this.healed.get(`${node} ${key}`)
        if (healed !== undefined) { this.note(node, key, healed); this.backIn.add('') }
        else if (kind === 'cell') this.note(node, key, e && typeof e === 'object' ? cx.decCell(e, this.self(node), ofCell(node, key)).lost : undefined)
        else if (kind) this.note(node, key, e && holds(e, key) && (kind === 'name' ? cx.decName(e) : cx.decProp(this.self(node), key, e)).lost ? e : undefined)
      }
      return e
    }
    switch (o.op) {
      case 'set': {
        if (o.n?.[0] === 'c' && (o.k === 'name' || o.k === 'formula' || (!this.undoing && (o.k === 'type' || o.k === 'kind'))) && typeof o.v === 'string') this.remember(o)
        const v = say(o.n ?? DOC_NODE, o.k, o.v)
        const ax = o.n?.[0] !== 's' ? null : o.k === OUTLINE.row ? 'row' : o.k === OUTLINE.col ? 'col' : null, to = ax && !this.hid.plain ? this.andGone(nodeSheet(o.n!), ax, v, [o.l, o.a]) : v
        o = { ...o, ...('v' in o || to !== undefined ? { v: to } : {}) } as Op
        break
      }
      case 'ovr': {
        const { sh, m } = o, at = (k: string): [string, string] => [rowNode(sh, Number(k.slice(k.indexOf(':') + 1))), oKey(k.slice(0, k.indexOf(':')))]
        const keys = o.keys
        this.remember(o)
        o = { ...o, v: o.v.map((v, i) => say(...at(keys[i]), v, !!(m[i] & 1)) as CellOverride | null) }
        break
      }
      case 'cell': if (!this.bringing) this.remember(o); break
      // (rows that come with their values, a paste above all)
      case 'rins': if (!this.undoing) { let left = 50; for (const [col, v] of Object.entries(o.vals ?? {})) { const rids = o.rids.slice(0, left); left -= rids.length; if (rids.length) this.remember({ a: o.a, s: o.s, l: o.l, op: 'cell', sh: o.sh, col, rids, v }) } } break // (fifty of a paste in all: it says nothing of what was typed before it)
      case 'cvc': {
        const { sh, m, keys } = o
        this.remember(o)
        o = { ...o, v: o.v.map((v, i) => say(shNode(sh), cvKey(keys[i]), v, !!(m[i] & 1)) as CanvasCell | null), ...(o.mv ? { mv: o.mv.map((c) => cx.encCell(c, sh)) } : {}) }
        break
      }
      case 'ins': {
        if (o.n[0] === 'c' && typeof (o.node as Column).formula === 'string') o = { ...o, node: { ...o.node, formula: say(o.n, 'formula', (o.node as Column).formula) } as Column }
        if (o.n[0] !== 's') break
        this.stale = true // (a duplicate starts afresh)
        const n = o.n, id = nodeSheet(n)
        for (const k of Object.keys(this.lost[n] ?? {})) if (isCvKey(k) && this.where(id, k, cx) === null) this.note(n, k, undefined)
        this.backIn.add(id)
        const more = unsaid(this.lost[n], o.node) // (our own sheet gets these back in `recut`, if their lines are there again)
        const node = { ...more, ...cx.encSheet(o.node as Sheet, (kind, k, v) => this.told(cx, kind === 'over' ? rowNode(id, Number(k.slice(k.indexOf(':') + 1))) : n, kind === 'cell' ? cvKey(k) : kind === 'over' ? oKey(k.slice(0, k.indexOf(':'))) : k, v, id)) } as unknown as Record<string, unknown>
        for (const ax of ['row', 'col'] as const) { const f = this.andGone(id, ax, node[OUTLINE[ax]], [o.l, o.a]); if (f !== undefined) node[OUTLINE[ax]] = f }
        if ((o.node as Sheet).kind === 'canvas') this.withGone(id, node, [o.l, o.a])
        o = { ...o, node: node as unknown as Sheet }
        // what is known of it from here on is what this says of it, not of a version that somebody else brought back
        const known = new Set<string>()
        const rows = rowNode(id, 0).slice(0, -1)
        for (const node of Object.keys(this.lost)) if (node.startsWith(rows)) for (const k of Object.keys(this.lost[node])) this.note(node, k, undefined)
        for (const [kind, k, v] of cx.decSheet(o.node as Sheet).lost) { known.add(kind === 'cell' ? cvKey(k) : k); this.noteOf(id, kind, k, v) }
        for (const [at, v] of this.healed) if (at.startsWith(rows)) this.note(at.slice(0, at.indexOf(' ')), at.slice(at.indexOf(' ') + 1), v)
        for (const [at, v] of this.healed) if (at.startsWith(`${n} `)) { known.add(at.slice(n.length + 1)); this.note(n, at.slice(n.length + 1), v) }
        for (const k of Object.keys(this.lost[n] ?? {})) if (!known.has(k) && !(k in more)) this.note(n, k, undefined)
        break
      }
    }
    const named = o.op === 'lin' ? (typeof o.after === 'string' ? [splitId(o.after)[0]] : []).concat((o.beside ?? []).flatMap(([id]) => (typeof id === 'string' ? [splitId(id)[0]] : []))) : [...blocksIn(o)].filter((b) => this.blocks.has(b))
    return named.length ? { ...o, b: named } : o
  }
  private remember(o: CvCellOp | CellOp | OvrOp | SetOp): void {
    const now = Date.now()
    if (o.op === 'set') { const at = `${nodeSheet(o.n!)} \u0005${nodeTail(o.n!)}:${o.k}`; this.typed.delete(at); this.typed.set(at, now); this.typedAs.set(at, o.s); return }
    const cells = o.op === 'cvc' ? null : o.op === 'cell' ? o.rids.map((r, i) => [`${o.col}:${r}`, o.v[i]] as const) : o.keys.map((k, i) => [k, o.v[i]?.f ?? o.v[i]?.v] as const)
    if (cells) for (const [k, v] of cells.slice(0, 50)) if (v !== undefined && v !== null) { const at = `${o.sh} \u0004${k}`; this.typed.delete(at); this.typed.set(at, now); this.typedAs.set(at, o.s) }
    if (o.op === 'cvc')
    for (let i = 0; i < Math.min(o.keys.length, 50); i++) if (o.v[i]?.v !== undefined || o.v[i]?.f !== undefined) { this.typed.delete(`${o.sh} ${o.keys[i]}`); this.typed.set(`${o.sh} ${o.keys[i]}`, now); this.typedAs.set(`${o.sh} ${o.keys[i]}`, o.s) }
    for (const k of this.typed.keys()) { if (this.typed.size <= 200) break; this.typed.delete(k) }
    for (const k of this.typedAs.keys()) if (!this.typed.has(k)) this.typedAs.delete(k)
  }

  /** where a cell's or a size's register is now: `B7`, `C`, `4`, or null */
  private where(sh: string, key: string, cx = this.cx()): string | null {
    const k = cvAddr(key)
    if (key[0] === 'g' || key[0] === 'p') return cx.addr(sh, k)
    return cx.sizeAt(sh, key[0] + k)?.slice(1) ?? null
  }
  /** a sheet as a peer sent it, for this document */
  private sheetIn(s: Sheet, at: Reg): { sheet: Sheet; known: () => void } {
    this.stale = true // it may say what its sender knew of its lines, or nothing
    const gone: Record<string, LineRun[]> = {}, d = this.cx().decSheet(s, (k) => (gone[k] ??= [])), n = shNode(s.id)
    // (what is known of it takes the place of what was, once that has been put away)
    const known = (): void => {
    for (const [k, l] of Object.entries(gone)) this.hideGone(s.id, k, l, at)
    delete this.lost[n]
    for (const node of Object.keys(this.lost)) if (node.startsWith(rowNode(s.id, 0).slice(0, -1))) delete this.lost[node]
    for (const [kind, k, v] of d.lost) this.noteOf(s.id, kind, k, v)
    }
    return { sheet: clone(d.sheet), known }
  }
  noteOf(sh: string, kind: 'cell' | 'over' | 'prop', k: string, v: unknown): void {
    if (kind === 'over') this.note(rowNode(sh, Number(k.slice(k.indexOf(':') + 1))), oKey(k.slice(0, k.indexOf(':'))), v)
    else this.note(shNode(sh), kind === 'cell' ? cvKey(k) : k, v)
  }
  /** what was kept of a node that is whole again. (Of a spreadsheet that is put in whole: all, it is of the version before.) */
  private dropStash(n: string, cells = false): void {
    const st = this.stash[n]
    if (!st) return
    for (const k of Object.keys(st)) if (!isCvKey(k) || cells) delete st[k]
    if (!Object.keys(st).length) delete this.stash[n]
  }

  /** Lines about to be deleted: everything in them is parked, each value with its stamp. */
  private park(sheet: CanvasSheet, ax: AxisName, ids: readonly LineRun[]): void {
    const n = shNode(sheet.id), cx = this.cx(), x = this.lines.of(sheet.id, ax)
    const gone = ids.flatMap(([id, k]) => x.places(id, k)).sort((p, q) => p[0] - q[0])
    const inside = (p: number): boolean => {
      let lo = 0, hi = gone.length - 1
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (gone[m][0] <= p) lo = m; else hi = m - 1 }
      return !!gone[lo] && gone[lo][0] <= p && p <= gone[lo][1]
    }
    for (const a1 in sheet.cells) {
      if (!inside(lineAt(a1, ax))) continue
      const cell = sheet.cells[a1], k = cx.key(sheet.id, a1), v = this.kept(n, cvKey(k), cell)
      for (const key of [cvKey(k), cvPKey(k)]) this.keep(n, key, v, this.auth(n, key))
      this.note(n, cvKey(k), undefined)
    }
    for (const [k, v] of Object.entries((ax === 'row' ? sheet.rows : sheet.cols) ?? {})) {
      const key = cvZKey(ax === 'row' ? 'h' : 'w', cx.sizeKey(sheet.id, (ax === 'row' ? 'h' : 'w') + k).slice(1)), at = ax === 'row' ? Number(k) - 1 : idsAt(`${k}1`)?.[1] ?? -1
      if (inside(at)) this.keep(n, key, v, this.auth(n, key))
    }
  }

  /** One insert or delete that is in the state already or about to be, made in the document. */
  private shift(doc: DashDoc, sh: string, axis: AxisName, at: number, count: number, step: LineStep, res: ApplyResult): void {
    const sheet = canvasOf(doc, sh)
    // (a sheet that is not here at all: its lines move too, for the formulas that point into it)
    if (at >= 0 && (sheet || !doc.sheets.some((s) => s.id === sh))) {
      const p: CanvasShift = { op: 'shiftCanvas', sheet: sh, axis, at, count }, was = this.lines
      const seats = was.seats(sh), told = count < 0 && sheet && was.sorted(sh) ? this.typedHere(sh) : null
      if (count < 0 && sheet) {
        if (!told) this.taken(doc, sh, axis, at, -count)
        this.park(sheet, axis, was.of(sh, axis).runs(at, -count))
      }
      if (sheet) this.keepHidden(sheet, axis, count < 0 ? was.of(sh, axis).runs(at, -count) : was.of(sh, axis).runs(MAX_LINES[axis] - count, count), was.of(sh, axis))
      const back = applyCanvasShift(doc, p, this.names())
      this.noteCuts(p, was)
      if (count > 0) this.pushedOff(sh, back, was)
      this.put(sh, axis, step)
      this.seat(doc, sh, seats, res)
      this.recut(doc, new Set([sh]))
      if (told) this.takenFrom(sh, axis, at, told)
      res.changed = true
      if (!sheet) return
      this.rehide(doc, sh, axis)
      res.structure = true
      // (a record that somebody else's sort has put in the row that goes stays, in another: said before the row goes)
      const rows = was.of(sh, 'row'), then = was.holding(sh, seats)
      if (axis === 'row' && count < 0) this.saySeats(sh, then, rows, at)
      this.onLines?.({ sheet: sh, axis, at, count }, false)
      if (axis === 'row' && count > 0) this.saySeats(sh, then)
    } else this.put(sh, axis, step)
  }
  /** At how many steps they are made all at once. (A rig sets it to 1.) */
  static many = 6
  /**
   * Many inserts and deletes at once. Each by itself walks the whole workbook; together
   * they are one walk: everything into identities, and back out where those are now.
   */
  private relay(doc: DashDoc, steps: Array<{ sh: string; ax: AxisName; s: LineStep }>, res: ApplyResult): void {
    const was = this.lines
    let to = was
    for (const { sh, ax, s } of steps) to = stepped(to, sh, ax, s)
    const moved: Array<{ sheet: string; axis: AxisName; at: number; count: number }> = []
    for (const sh of new Set(steps.map((x) => x.sh))) {
      const sheet = canvasOf(doc, sh)
      if (!sheet) continue
      const gone = { row: [] as LineRun[], col: [] as LineRun[] }
      for (const axis of ['row', 'col'] as const) for (const m of was.of(sh, axis).stepsTo(to.of(sh, axis))) {
        moved.push({ sheet: sh, axis, ...m })
        if (m.count > 0) continue
        this.taken(doc, sh, axis, m.at, -m.count)
        gone[axis].push(...was.of(sh, axis).runs(m.at, -m.count))
      }
      if (gone.row.length) this.park(sheet, 'row', gone.row)
      if (gone.col.length) this.park(sheet, 'col', gone.col)
      for (const axis of ['row', 'col'] as const) {
        const more = Math.min(MAX_LINES[axis], moved.reduce((n, m) => n + (m.sheet === sh && m.axis === axis && m.count > 0 ? m.count : 0), 0))
        this.keepHidden(sheet, axis, [...gone[axis], ...(more ? was.of(sh, axis).runs(MAX_LINES[axis] - more, more) : [])], was.of(sh, axis))
      }
      // what is pushed past the end of the sheet
      const a = this.cx(was), b = this.cx(to), off: Record<string, CanvasCell> = {}
      for (const [k, c] of Object.entries(sheet.cells)) {
        const key = a.key(sh, k), id = idsOf(key)
        if (!id || b.addr(sh, key) !== null) continue
        if (to.of(sh, 'row').off(to.rowOf(sh, id[0], id[1]) ?? id[0]) || to.of(sh, 'col').off(id[1])) { off[k] = c; continue }
        // (a record that has no row any more, though the row it lay in is there)
        if (was.sorted(sh) || to.sorted(sh)) this.keepAt(sh, key, c)
      }
      if (Object.keys(off).length) this.pushedOff(sh, { restore: off } as unknown as CanvasShift, was)
    }
    const a = this.cx(was)
    const sheets = doc.sheets.map((s) => {
      const n = shNode(s.id)
      return a.encSheet({ ...s, ...unsaid(this.lost[n], s) } as Sheet, (kind, k, v) => {
        const lost = this.lost[kind === 'over' ? rowNode(s.id, Number(k.slice(k.indexOf(':') + 1))) : n]?.[kind === 'cell' ? cvKey(k) : kind === 'over' ? oKey(k.slice(0, k.indexOf(':'))) : k]
        return kind === 'prop' ? (lost === undefined ? a.encProp(s.id, k, v) : withHidden(k, lost, a.encProp(s.id, k, v))) : v && typeof v === 'object' ? a.encCell(v, s.id, lost as LostCell | undefined, kind === 'cell' ? k : undefined) : v
      })
    })
    const names = Object.entries(doc.names ?? {}).map(([k, d]) => [k, this.lost[DOC_NODE]?.[`names.${k}`] ?? a.encName(d)] as const)
    for (const x of steps) this.put(x.sh, x.ax, x.s)
    const b = this.cx()
    sheets.forEach((e, i) => {
      const s = doc.sheets[i] as unknown as Record<string, unknown>, d = b.decSheet(e), n = shNode(e.id)
      delete this.lost[n]
      for (const node of Object.keys(this.lost)) if (e.kind === 'table' && node.startsWith(rowNode(e.id, 0).slice(0, -1))) delete this.lost[node]
      for (const [kind, k, v] of d.lost) this.noteOf(e.id, kind, k, v)
      const next = d.sheet as unknown as Record<string, unknown>
      for (const k of Object.keys(s)) if (!(k in next)) delete s[k]
      Object.assign(s, next)
    })
    if (doc.names) {
      const out: Record<string, unknown> = {}
      for (const [k, e] of names) { const d = b.decName(e); out[k] = d.v; this.note(DOC_NODE, `names.${k}`, d.lost ? e : undefined) }
      doc.names = out as DashDoc['names']
    }
    for (const { sh, ax } of steps) this.rehide(doc, sh, ax)
    res.changed = res.structure = true
    for (const m of moved) this.onLines?.(m, false)
    for (const sh of new Set(steps.map((x) => x.sh))) this.saySeats(sh, was)
  }
  /** Records lie in other rows than they did: whoever remembers a cell by its place goes along (`to`: the row that what was in
   *  this cell is in now; -1: in none). `rows`: the places of before; `gone`: the row that is about to go. */
  onSeats?: (s: { sheet: string; to: (row: number, col: number) => number }) => void
  saySeats(sh: string, was: Lines, rows = this.lines.of(sh, 'row'), gone = -1): void {
    if (!this.onSeats || sameSeats(was.seats(sh), this.lines.seats(sh))) return
    const now = this.lines, cols = now.of(sh, 'col')
    this.onSeats({ sheet: sh, to: (row, col) => { const c = cols.at(col), r = now.rowOf(sh, was.recordAt(sh, rows.at(row), c), c); return r === null ? gone : rows.pos(r) } })
  }
  /** what an insert pushed past the end of the sheet: kept, for when it fits again */
  private pushedOff(sh: string, back: CanvasShift, was: Lines): void {
    const n = shNode(sh), cx = this.cx(was)
    for (const [a1, c] of Object.entries(back.restore ?? {})) {
      const k = cx.key(sh, a1), v = clone(cx.encCell(c, sh, this.lost[n]?.[cvKey(k)] as LostCell | undefined, k))
      for (const key of [cvKey(k), cvPKey(k)]) this.keep(n, key, v, this.auth(n, key))
    }
  }
  /** what a shift cut short, from the text it had */
  private noteCuts(p: CanvasShift, was: Lines): void {
    const cx = this.cx(was)
    for (const c of cutsOf(p)) {
      const [node, key, self] = c.k === 'name' ? [DOC_NODE, `names.${c.key}`, ''] : c.k === 'prop' ? [shNode(c.sheet), c.key, c.sheet]
        : c.k === 'cell' ? [shNode(c.sheet), cvKey(cx.key(c.sheet, c.key)), c.sheet] : [rowNode(c.sheet, Number(c.key.slice(c.key.indexOf(':') + 1))), oKey(c.key.slice(0, c.key.indexOf(':'))), c.sheet]
      const had = this.lost[node]?.[key]
      if (c.k === 'prop' || c.k === 'name') { const l = had ?? this.plainly(node, bare(key, c.k === 'name' ? cx.encName(c.was) : cx.encProp(self, key, c.was))); if (l !== undefined) (this.lost[node] ??= {})[key] = l; continue }
      // every reference of it; `recut` drops the ones that are whole
      ;(this.lost[node] ??= {})[key] = cx.allOf(c.was, self, had as LostCell | undefined, ofCell(node, key))
    }
  }
  /** Work out again what a delete cut short, from the identities. */
  private recut(doc: DashDoc, on?: ReadonlySet<string>): void {
    const cx = this.cx(), by = new Map(doc.sheets.map((s) => [s.id, s]))
    let own = false
    for (const [node, keys] of Object.entries(this.lost)) for (const key in keys) {
      const lost = keys[key], kind = this.kindOf(node, key), self = this.self(node)
      if (on && kind === 'cell' && !about(lost, self, on) && !isLoose(lost)) continue // (it is of other sheets than those that changed)
      let left: unknown
      if (kind === 'name') {
        const name = key.slice('names.'.length)
        if (!doc.names || !(name in doc.names)) continue
        const d = cx.decName(lost)
        if (!own) { doc.names = { ...doc.names }; own = true } // (once: there may be thousands)
        doc.names[name] = d.v as NonNullable<DashDoc['names']>[string]
        left = d.lost ? lost : undefined
      } else if (kind === 'prop') {
        const s = by.get(self) as unknown as Record<string, unknown> | undefined
        if (!s) continue
        const d = cx.decProp(self, key, lost)
        writeField(s, key, withHidden(key, d.v === undefined ? undefined : clone(d.v), readField(s, key)))
        left = d.lost ? lost : undefined
      } else if (kind === 'cell') {
        const cells = (by.get(self) as { cells?: Record<string, object> } | undefined)?.cells
        const at = node[0] === 'r' ? `${keyCol(key)}:${nodeTail(node)}` : cx.addr(self, cvAddr(key))
        const cell = at === null ? undefined : cells?.[at]
        if (!cells) continue
        if (!cell) { this.note(node, key, undefined); continue } // (cleared, or kept with its line: `park`)
        const d = cx.recell(cx, cell, self, lost as LostCell, ofCell(node, key))
        if (d.cell !== cell) cells[at!] = d.cell
        left = d.lost
      }
      if (left === undefined) delete keys[key]; else keys[key] = left
    }
    for (const [node, keys] of Object.entries(this.lost)) if (!Object.keys(keys).length) delete this.lost[node]
  }
  /** Tell somebody that what they typed a moment ago goes with a row another deletes. */
  private taken(doc: DashDoc, sh: string, axis: AxisName, at: number, count: number): void {
    if (!this.onTaken || !this.typed.size) return
    const sheet = canvasOf(doc, sh), cx = this.cx(), said: string[] = []
    for (const [k, when] of this.typed) {
      const i = k.indexOf(' ')
      if (k.slice(0, i) !== sh || !this.tells(k, when)) continue
      const a1 = cx.addr(sh, k.slice(i + 1)), p = a1 === null ? null : idsAt(a1)
      if (!p || p[axis === 'row' ? 0 : 1] < at || p[axis === 'row' ? 0 : 1] >= at + count) continue
      const c = sheet?.cells[a1!], v = c?.f ?? c?.v
      if (v === undefined || v === null || v === '' || this.reg(shNode(sh), cvKey(k.slice(i + 1)))?.[1] !== this.actor) continue
      said.push(String(v).slice(0, 80))
      this.typed.delete(k)
    }
    if (said.length) this.onTaken({ sheet: sh, axis, at, said })
  }

  /** …and in a dataset: what goes with these rows or columns, or is not in the spreadsheet that somebody made of it (`now`). */
  /** Is it told that this is gone? Within two minutes of it always, and later when whoever took it away had not heard of it (`heardBy`; for a sheet: `sheetGone`) */
  private heardBy: Record<string, number> | undefined
  private sheetGone = new Map<string, Record<string, number> | undefined>()
  private tells(k: string, when: number, by = this.heardBy): boolean { return Date.now() - when <= 120_000 || (!!by && this.typedAs.has(k) && (by[this.actor] ?? 0) < this.typedAs.get(k)!) }
  private takenIn(t: TableSheet, axis: 'row' | 'col' | 'sheet' | 'range' | 'type', gone: (rid: number, col: string) => boolean, now?: CanvasSheet, heard?: Record<string, number>, by = heard ?? this.heardBy): void {
    if (!this.onTaken || !this.typed.size) return
    const said: string[] = [], retyped = new Set<string>(), cells: Array<{ col: string; rid: number }> = [], rids = rleExpand(t.rids)
    const known = (k: string): boolean => !!heard && typeof heard[this.actor] === 'number' && (this.typedAs.get(k) ?? 0) <= heard[this.actor]
    // (the name or the formula of a column, too)
    if (axis !== 'row') for (const [k, at] of this.typed) {
      const m = k.startsWith(`${t.id} \u0005`) ? k.slice(t.id.length + 2) : '', i = m.lastIndexOf(':'), c = i < 0 ? undefined : t.columns.find((x) => x.id === m.slice(0, i)), v = c?.[m.slice(i + 1) as 'name' | 'formula']
      if (!c || !v || !this.tells(k, at, by) || !gone(-1, c.id) || known(k) || (now && !heard) || this.reg(colNode(t.id, c.id), m.slice(i + 1))?.[1] !== this.actor) continue
      const f = m.slice(i + 1)
      if (f === 'type' || f === 'kind') { if (axis !== 'col') continue; retyped.add(String(c.name).slice(0, 80)) } else said.push(String(v).slice(0, 80))
      this.typed.delete(k)
    }
    for (const [k, at] of this.typed) {
      const m = k.startsWith(`${t.id} \u0004`) ? k.slice(t.id.length + 2) : '', i = m.lastIndexOf(':'), col = m.slice(0, i), rid = Number(m.slice(i + 1))
      if (i < 0 || !this.tells(k, at, by) || !gone(rid, col) || known(k)) continue
      const node = rowNode(t.id, rid), c = t.cells?.[m], r = rids.indexOf(rid), v = c?.f ?? c?.v ?? (t.data[col] && r >= 0 ? readCell(t.data[col], r) : undefined)
      if (v === undefined || v === null || v === '' || (this.reg(node, vKey(col))?.[1] !== this.actor && this.reg(node, oKey(col))?.[1] !== this.actor)) continue
      if (axis === 'type') cells.push({ col, rid })
      if (now) { const there = now.cells[formatRef({ row: r + 1, col: t.columns.findIndex((x) => x.id === col), absRow: false, absCol: false })]; if (there && (c?.f !== undefined ? there.f !== undefined : String(there.v) === String(v))) continue }
      said.push(String(v).slice(0, 80))
      this.typed.delete(k)
    }
    if (retyped.size && !said.length) this.onTaken({ sheet: t.id, axis, at: 0, said: [...retyped], retyped: true }) // (what was typed says as much)
    if (said.length) this.onTaken({ sheet: t.id, axis, at: 0, said, ...(axis === 'type' ? { cells } : {}) })
  }
  /** What this person typed, and is there: a state brings a delete without the edit that made it, so it is looked at before and after (`typedGone`) */
  typedThere(doc: DashDoc): Array<{ k: string; sh: string; col?: string; rid?: number; text: string }> {
    if (!this.onTaken || !this.typed.size) return []
    const cx = this.cx()
    return [...this.typed.keys()].flatMap((k) => {
      const i = k.indexOf(' '), sh = k.slice(0, i), at = k.slice(i + 1), s = doc.sheets.find((x) => x.id === sh), m = at.slice(1), j = m.lastIndexOf(':'), col = m.slice(0, j)
      let v: unknown, more: { col?: string; rid?: number } = {}
      if (s?.kind === 'canvas') { const a1 = cx.addr(sh, at), c = a1 === null ? undefined : s.cells[a1]; if (this.reg(shNode(sh), cvKey(at))?.[1] === this.actor) v = c?.f ?? c?.v }
      else if (s?.kind === 'table' && at[0] === '\u0004') {
        const rid = Number(m.slice(j + 1)), n = rowNode(sh, rid), c = s.cells?.[m]; more = { col, rid }
        if (rleHas(s.rids, rid) && (this.reg(n, vKey(col))?.[1] === this.actor || this.reg(n, oKey(col))?.[1] === this.actor)) v = c?.f ?? c?.v ?? (s.data[col] ? readCell(s.data[col], rleIndex(s.rids, rid)) : undefined)
      } else if (s?.kind === 'table' && at[0] === '\u0005' && /:(?:name|formula)$/.test(m) && this.reg(colNode(sh, col), m.slice(j + 1))?.[1] === this.actor) { v = s.columns.find((c) => c.id === col)?.[m.slice(j + 1) as 'name' | 'formula']; more = { col } }
      return v === undefined || v === null || v === '' ? [] : [{ k, sh, ...more, text: String(v).slice(0, 80) }]
    })
  }
  typedGone(doc: DashDoc, was: ReturnType<DashSync['typedThere']>, vv: Record<string, number>): void {
    const by = new Map<string, { sheet: string; axis: AxisName | 'sheet'; said: string[] }>(), cx = this.cx()
    for (const { k, sh, col, rid, text } of was) {
      const when = this.typed.get(k), s = doc.sheets.find((x) => x.id === sh); if (when === undefined || !this.tells(k, when, vv)) continue
      const axis: AxisName | 'sheet' | null = !s ? 'sheet' : s.kind === 'table' ? (col === undefined ? null : !s.columns.some((c) => c.id === col) ? 'col' : rid !== undefined && !rleHas(s.rids, rid) ? 'row' : null)
        : col === undefined && cx.addr(sh, k.slice(sh.length + 1)) === null ? (cx.colHere(sh, k.slice(sh.length + 1)) ? 'row' : 'col') : null
      if (!axis) continue
      this.typed.delete(k); const at = `${sh} ${axis}`; (by.get(at) ?? by.set(at, { sheet: sh, axis, said: [] }).get(at)!).said.push(text)
    }
    for (const x of by.values()) this.onTaken?.({ ...x, at: 0 })
  }
  private takenSheet(sh: string): void {
    if (!this.onTaken || !this.typed.size) return
    if (this.attic[sh]?.kind === 'table') { this.takenIn(this.attic[sh] as TableSheet, 'sheet', () => true, undefined, undefined, this.sheetGone.get(sh)); return }
    const s = this.attic[sh], cx = this.cx(), said: string[] = [], by = this.sheetGone.get(sh)
    for (const [k, when] of this.typed) {
      if (k.slice(0, k.indexOf(' ')) !== sh) continue
      const a1 = cx.addr(sh, k.slice(k.indexOf(' ') + 1)), c = a1 === null || s?.kind !== 'canvas' ? undefined : s.cells[a1], v = c?.f ?? c?.v, tells = this.tells(k, when, by)
      this.typed.delete(k)
      if (tells && v !== undefined && v !== null && v !== '' && this.reg(shNode(sh), cvKey(k.slice(k.indexOf(' ') + 1)))?.[1] === this.actor) said.push(String(v).slice(0, 80))
    }
    if (said.length) this.onTaken({ sheet: sh, axis: 'sheet', at: 0, said })
  }

  private applyLin(doc: DashDoc, op: LinOp, res: ApplyResult): void {
    for (const [id, n, l, a] of op.off ?? []) this.mark(doc, op.sh, op.ax, [[id, n]], true, l, a, res)
    const x = this.lines.of(op.sh, op.ax), block = blockOf(op, x)
    if (block) this.shift(doc, op.sh, op.ax, x.withBlock(block).pos(lineId(op.id, 0)), op.n, { block }, res)
    else if (!x.blocks.has(op.id)) return
    this.unparkAll(doc, res)
    this.drainPending(doc, blockNode(op.id), res)
  }
  private applyLst(doc: DashDoc, op: LstOp, res: ApplyResult): void {
    if (op.recs?.length) this.putSeat(doc, op.sh, meantStep(op.recs, op.l, op.a), res)
    this.mark(doc, op.sh, op.ax, op.ids, !!op.dead, op.l, op.a, res)
    if (op.vals ? this.waits(doc, { ...op, ids: [] }) : !canvasOf(doc, op.sh)) return
    const b = this.placing(doc, op.sh)
    for (const [r, vals] of op.vals ?? []) for (const [k, v] of Object.entries(vals)) this.place(b, k, v, r, 'lost')
    this.unpark(b)
    this.write(doc, b, res)
  }
  /** The first and the last column of the list that is filtered here, when one of them is deleted. */
  private listEnds(sh: string): readonly [LineId, LineId] | undefined {
    const ref = (this.lost[shNode(sh)]?.filter as { ref?: unknown } | undefined)?.ref
    if (typeof ref !== 'string') return undefined
    const c = this.cx().corners(ref)
    return c ? [c[0][1], c[1][1]] : undefined
  }
  /** Somebody has sorted a list. */
  private applySrt(doc: DashDoc, op: SrtOp, res: ApplyResult): void {
    if (this.waits(doc, op)) return
    const groups = groupsOf(op.v), had = this.lines.known(op.sh).order
    if (!groups) return
    // (at the same moment as this person, who is told: the later one stands, whole)
    if (had?.at[1] === this.actor && op.a !== this.actor && newer(op.l, op.a, [had.at[0], had.at[1]]) && !(op.on && !older(op.on[0], op.on[1], [had.at[0], had.at[1]]))) this.onOutsorted?.(op.sh)
    this.putSeat(doc, op.sh, { order: { at: [op.l, op.a], groups }, l: op.l, a: op.a }, res)
  }
  /** a name for a cell that stays, wherever its row goes (growthui.ts) */
  nameOfCell(sheet: string, a1: string): string { return this.cx().key(sheet, a1) }
  cellsNamed(sheet: string): (name: string) => string | null { const cx = this.cx(); return (name) => cx.addr(sheet, name) }
  /** somebody else sorted the list of this sheet at the same moment, and theirs stands */
  onOutsorted?: (sheet: string) => void
  private putSeat(doc: DashDoc, sh: string, s: LineStep, res: ApplyResult): void {
    const was = this.lines.seats(sh)
    this.put(sh, 'row', s)
    this.seat(doc, sh, was, res)
    this.saySeats(sh, this.lines.holding(sh, was))
  }
  /** Records that lie elsewhere now go there; what is of one that has no row is parked, and what was is put back. */
  private seat(doc: DashDoc, sh: string, was: Seats, res: ApplyResult): void {
    const sheet = canvasOf(doc, sh)
    if (!sheet || sameSeats(was, this.lines.seats(sh))) return
    const before = this.lines.holding(sh, was), a = this.cx(before), b = this.cx(), n = shNode(sh), cells = sheet.cells, rows = this.lines.of(sh, 'row'), cols = this.lines.of(sh, 'col'), then = before.seats(sh).groups, now = this.lines.seats(sh).groups
    // (only cells that there are: an order may name every row of the sheet, in every column)
    interface Go { at: number; to: number; rec: LineId; cell: CanvasCell }
    const moves = new Map<string, { id: LineId; list: Go[] } | null>(), groups = new Map<string, Map<number, [number, LineId] | null>>()
    const inside = new Map<string, { id: LineId; by: Map<number, [number, LineId] | null> } | null>()
    for (const k in cells) {
      let i = 0
      while (i < k.length && k.charCodeAt(i) > 57) i++
      const name = k.slice(0, i)
      let on = inside.get(name)
      if (on === undefined) {
        const c = lettersToCol(name), id = c >= 0 ? cols.at(c) : undefined, g = id === undefined ? -1 : then.findIndex((x) => inGroup(cols, x, id)), h = id === undefined ? -1 : now.findIndex((x) => inGroup(cols, x, id))
        if (g >= 0 || h >= 0) { const key = `${g} ${h}`; let by = groups.get(key); if (!by) groups.set(key, by = new Map()); on = { id: id!, by } } else on = null
        inside.set(name, on)
      }
      if (!on) continue
      const at = Number(k.slice(i)) - 1
      let to = on.by.get(at)
      if (to === undefined) {
        const rec = before.recordAt(sh, rows.at(at), on.id), row = this.lines.rowOf(sh, rec, on.id), p = row === null ? -1 : rows.pos(row)
        on.by.set(at, to = p === at ? null : [p, rec])
      }
      if (!to || !cells[k]) continue
      let m = moves.get(name)
      if (!m) moves.set(name, m = { id: on.id, list: [] })
      m.list.push({ at, to: to[0], rec: to[1], cell: cells[k] as CanvasCell })
    }
    for (const [name, m] of moves) {
      const put = new Set<number>()
      for (const { to: place, rec, cell } of m!.list) {
        const key = keyOf(rec, m!.id), lost = this.lost[n]?.[cvKey(key)] as LostCell | undefined
        if (place < 0) { this.keepAt(sh, key, cell, a); continue }
        put.add(place)
        if (!lost && !CELL_FIELDS.some((f) => (cell as Record<string, unknown>)[f] !== undefined)) { cells[name + (place + 1)] = cell; continue }
        const d = a.recell(b, cell, sh, lost, key)
        cells[name + (place + 1)] = d.cell
        this.note(n, cvKey(key), d.lost)
      }
      for (const { at } of m!.list) if (!put.has(at)) delete cells[name + (at + 1)]
    }
    // (what a filter hides are records too)
    for (const k of Object.keys({ ...sheet, ...this.lost[n] })) {
      if (!k.startsWith('filterBy:')) continue
      const v = readField(sheet, k), e = this.lost[n]?.[k] ?? (v === undefined ? undefined : a.encProp(sh, k, v)), d = e === undefined ? undefined : b.decProp(sh, k, e)
      if (!d) continue
      writeField(sheet, k, d.v === undefined ? undefined : clone(d.v))
      this.note(n, k, d.lost ? e : undefined)
    }
    const p = this.placing(doc, sh)
    this.unpark(p)
    this.write(doc, p, res)
    res.changed = true
  }
  /** parks a cell, both halves, each with its stamp */
  private keepAt(sh: string, key: string, c: CanvasCell, cx = this.cx()): void {
    const n = shNode(sh), v = cx.encCell(c, sh, this.lost[n]?.[cvKey(key)] as LostCell | undefined, key)
    for (const k of [cvKey(key), cvPKey(key)]) this.keep(n, k, v, this.auth(n, k))
    this.note(n, cvKey(key), undefined)
  }
  /** cells of a sorted sheet that this person typed not long ago: which were there before others' edit */
  private typedHere(sh: string): Map<string, string> {
    const cx = this.cx(), sheet = canvasOf(this.doc, sh), out = new Map<string, string>(), now = Date.now()
    for (const [k, when] of this.typed) {
      const i = k.indexOf(' ')
      if (k.slice(0, i) !== sh || now - when > 120_000) continue
      const at = cx.addr(sh, k.slice(i + 1)), c = at === null ? undefined : sheet?.cells[at], v = c?.f ?? c?.v
      if (v !== undefined && v !== null && v !== '' && this.reg(shNode(sh), cvKey(k.slice(i + 1)))?.[1] === this.actor) out.set(k, String(v).slice(0, 80))
    }
    return out
  }
  /** …and are not any more: they went with a row */
  private takenFrom(sh: string, axis: AxisName, at: number, was: Map<string, string>): void {
    const cx = this.cx(), said: string[] = []
    for (const [k, v] of was) if (cx.addr(sh, k.slice(k.indexOf(' ') + 1)) === null) { said.push(v); this.typed.delete(k) }
    if (said.length) this.onTaken?.({ sheet: sh, axis, at, said })
  }
  /** Lines deleted or brought back, group by group as they lie. */
  private mark(doc: DashDoc, sh: string, ax: AxisName, ids: readonly LineRun[], dead: boolean, l: number, a: string, res: ApplyResult): void {
    let quiet = false
    const news = this.lines.of(sh, ax).affected(ids, dead, l, a)
    if (news.length >= DashSync.many) { this.relay(doc, [{ sh, ax, s: { ids: news.map((g): LineRun => [lineId(g.src, g.from), g.to - g.from + 1]), dead, l, a } }], res); return }
    for (const g of news) {
      // what is one piece of a source may lie in several places
      for (let k = g.from; k <= g.to;) {
        const x = this.lines.of(sh, ax)
        if (g.live === g.will) {
          // (when a line was deleted says who knew, and so which record was meant: at once, the next step goes by what the document says)
          const was = this.lines.seats(sh)
          this.put(sh, ax, { src: g.src, from: k, to: g.to, dead, l, a })
          this.seat(doc, sh, was, res)
          this.saySeats(sh, this.lines.holding(sh, was))
          quiet = true
          break
        }
        const run = dead ? x : x.withMark(g.src, k, g.to, false, l, a)
        const at = run.pos(lineId(g.src, k)), here = at < 0 ? undefined : run.places(lineId(g.src, k), g.to - k + 1).find(([p]) => p === at)
        // (past the end of the sheet: the rest of its stretch is there too)
        const n = here ? here[1] - at + 1 : Math.min(run.rest(lineId(g.src, k)), g.to - k + 1)
        this.shift(doc, sh, ax, at, dead ? -n : n, { src: g.src, from: k, to: k + n - 1, dead, l, a }, res)
        k += n
      }
    }
    if (quiet) { this.recut(doc, new Set([sh])); this.rehide(doc, sh, ax) }
  }
  /** Formulas that a sort of this person's moves, where the text that the store makes does not say all, or something else
   *  than the others will have (`Codec.alike`): written when the store has moved them. */
  private localMoves: Array<{ sh: string; key: string; made: CanvasCell; cell: CanvasCell; lost?: LostCell }> = []
  private sortedHere(doc: DashDoc, p: { sheet: string; c0: number; c1: number; rows: number[]; from: number[] }, was: Lines): void {
    const s = canvasOf(doc, p.sheet)!, a = this.cx(this.lines.holding(p.sheet, was.seats(p.sheet))), b = this.cx(), n = shNode(p.sheet)
    for (let c = p.c0; c <= p.c1; c++) {
      const name = colToLetters(c)
      p.from.forEach((at, i) => {
        const cell = s.cells[name + (at + 1)] as CanvasCell | undefined
        if (!cell || !CELL_FIELDS.some((f) => (cell as Record<string, unknown>)[f] !== undefined)) return
        const key = a.key(p.sheet, name + (at + 1)), had = this.lost[n]?.[cvKey(key)] as LostCell | undefined
        // (nearly all of them: nothing but their own row, `$` rows and whole columns)
        if (!had && CELL_FIELDS.every((f) => { const x = (cell as Record<string, unknown>)[f]; return typeof x !== 'string' || ownRow(x, at) })) return
        const d = a.recell(b, cell, p.sheet, had, key), made = { ...cell } as Record<string, unknown>
        for (const f of CELL_FIELDS) if (typeof made[f] === 'string') made[f] = followRow(made[f] as string, at, p.rows[i], s.name, true)
        if (had || d.lost || CELL_FIELDS.some((f) => made[f] !== (d.cell as Record<string, unknown>)[f])) this.localMoves.push({ sh: p.sheet, key, made: made as unknown as CanvasCell, cell: d.cell, lost: d.lost })
      })
    }
  }
  private settleMoves(doc: DashDoc): void {
    for (const { sh, key, made, cell, lost } of this.localMoves.splice(0)) {
      const s = canvasOf(doc, sh), at = s && this.cx().addr(sh, key), is = at ? s!.cells[at] as Record<string, unknown> | undefined : undefined
      // (the same step may have written something else there)
      if (!is || CELL_FIELDS.some((f) => is[f] !== (made as Record<string, unknown>)[f])) continue
      s!.cells[at!] = { ...is, ...Object.fromEntries(CELL_FIELDS.flatMap((f) => (is[f] === undefined ? [] : [[f, (cell as Record<string, unknown>)[f]]]))) } as unknown as CanvasCell
      this.note(shNode(sh), cvKey(key), lost)
    }
  }
  /** local shifts waiting for the store to make them, with the lines as they were */
  private localShifts: Array<{ p: CanvasShift; was: Lines; hid: string[] }> = []
  /** sheets of ours that are back; '' for all there is */
  private backIn = new Set<string>()
  private settleLines(doc: DashDoc, res: ApplyResult): void {
    const shifts = this.localShifts.splice(0)
    if (!shifts.length) return
    for (const { p, was, hid } of shifts) {
      this.noteCuts(p, was)
      // (the store knows nothing of the sheets that are deleted: what they say moves too)
      const away = doc.sheets.filter((s) => hid.includes(s.id))
      if (!away.length) continue
      const q: CanvasShift = { op: 'shiftCanvas', sheet: p.sheet, axis: p.axis, at: p.at, count: p.count }
      applyCanvasShift({ sheets: away } as unknown as DashDoc, q, this.names())
      this.noteCuts(q, was)
    }
    for (const sh of this.lines.holds) { const seats = this.lines.seats(sh); this.lines = this.lines.freed(sh); this.seat(doc, sh, seats, res) }
    this.recut(doc)
    for (const { p } of shifts) this.rehide(doc, p.sheet, p.axis)
    this.unparkAll(doc, res)
    for (const { p } of shifts) this.onLines?.({ sheet: p.sheet, axis: p.axis, at: p.at, count: p.count }, true)
  }

  /**
   * Edits that make the rows and columns of this document those of `target`, which is it
   * with some of them put in or taken out since: a crash backup (restore.ts). A block
   * keeps its name, so one that was delivered before the crash is not put in twice.
   */
  follow(doc: DashDoc, target: DashDoc): Op[] { return this.whole(doc, () => this.followAll(doc, target)) }
  private followAll(doc: DashDoc, target: DashDoc): Op[] {
    this.doc = doc
    const out: Op[] = [], res: ApplyResult = { changed: false, structure: false }
    for (const t of target.sheets) {
      if (t.kind !== 'canvas' || !canvasOf(doc, t.id)) continue
      const j = t.lines ? readLines(t.lines) : null, to = new Lines().having(t.id, j ?? {})
      for (const ax of ['row', 'col'] as const) {
        const x = to.of(t.id, ax)
        for (const b of [...x.blocks.values()].sort((p, q) => p.l - q.l || (p.id < q.id ? -1 : 1))) {
          if (this.lines.of(t.id, ax).blocks.has(b.id)) continue
          const o: LinOp = { ...this.stamp(), op: 'lin', sh: t.id, ax, id: b.id, n: b.n, after: b.after, ...(b.beside ? { beside: b.beside } : {}), at: b.l }
          this.applyLin(doc, o, res)
          out.push(this.outward(o))
        }
      }
      // (the order they had sorted a list into, before what they deleted then)
      const then = to.known(t.id), had = this.lines.known(t.id).order
      if (then.order && (!had || newer(then.order.at[0], then.order.at[1], [had.at[0], had.at[1]]))) {
        const o: SrtOp = { ...this.stamp(), op: 'srt', sh: t.id, v: orderJSON(then.order)[2], ...(had ? { on: [had.at[0], had.at[1]] as Reg } : {}) }
        this.applySrt(doc, o, res)
        out.push(this.outward(o))
      }
      for (const ax of ['row', 'col'] as const) {
        const x = to.of(t.id, ax)
        for (const dead of [true, false]) {
          const st = this.stamp(), now = this.lines.of(t.id, ax)
          const ids = now.affected(dead ? x.dead() : now.dead(), dead, st.l, st.a).filter((g) => g.live === dead && g.will !== g.live)
            .flatMap((g): LineRun[] => (dead ? [[lineId(g.src, g.from), g.to - g.from + 1]] : Array.from({ length: g.to - g.from + 1 }, (_, i): LineRun => [lineId(g.src, g.from + i), 1]).filter(([id]) => x.pos(id) >= 0)))
          if (!ids.length) { this.seq--; this.vv[this.actor] = this.seq; continue }
          const recs = ax === 'row' && to.sorted(t.id) ? ids.flatMap(([id, k]) => { const [src, f] = splitId(id); return Array.from({ length: k }, (_, i) => lineId(src, f + i)) }).map((id): [LineId, Meant] => [id, to.meantWith(t.id, id)]).filter(([, l]) => l.length) : []
          const o: LstOp = { ...st, op: 'lst', sh: t.id, ax, ids, dead: dead ? 1 : 0, ...(recs.length ? { recs } : {}) }
          this.applyLst(doc, o, res)
          out.push(this.outward(o))
        }
      }
    }
    this.writeLines(doc)
    return out
  }
  /** these lines, from one document's sheets: `aligned` */
  learn(doc: DashDoc, other: DashDoc): void {
    this.whole(doc, () => {
      this.doc = doc
      const theirs = new Theirs(JSON.parse(JSON.stringify(other)) as DashDoc, this.toJSON()), res: ApplyResult = { changed: false, structure: false }, was = this.lines
      this.mergeLines(doc, theirs, res)
      for (const s of doc.sheets) if (s.kind === 'canvas') this.mergeCells(doc, theirs, s.id, was, res)
      this.writeLines(doc)
    })
  }

  /**
   * The spreadsheets whose rows and columns have no common start: in one of the two copies
   * lines were put in or taken out and there is no record of it (a script wrote the file).
   * The record is in the file, so only the contents can tell: one of the copies has none,
   * the other has one, and more of what they both hold is at the same PLACE than in the
   * same line. Merging those two by line, or by place, would be a guess.
   */
  unrelated(doc: DashDoc, rdoc: DashDoc, rstate: SyncStateJSON): string[] {
    this.doc = doc
    const theirs = new Theirs(rdoc, rstate), out: string[] = []
    for (const s of doc.sheets) {
      if (s.kind !== 'canvas' || this.lines.moved(s.id) === theirs.lines.moved(s.id) || this.hidden(s.id)) continue
      const r = rdoc.sheets.find((x) => x.id === s.id)
      if (r?.kind !== 'canvas') continue
      const [bare, full, cx] = this.lines.moved(s.id) ? [r, s, this.cx()] : [s, r, theirs.codec]
      let line = 0, place = 0
      for (const [a1, c] of Object.entries(full.cells)) {
        const v = JSON.stringify(c?.v)
        if (v === undefined || c.f !== undefined) continue
        const k = cx.key(s.id, a1), l = k.indexOf('|') < 0 && JSON.stringify(bare.cells[k]?.v) === v, p = JSON.stringify(bare.cells[a1]?.v) === v
        if (l !== p) { if (l) line++; else place++ }
      }
      if (place > line) out.push(s.id)
    }
    return out
  }
  /** Forget what is known of a sheet that is about to be somebody else's version. */
  forget(sheet: string): void {
    const n = shNode(sheet)
    delete this.want[sheet]
    for (const m of [this.regs, this.stash, this.lost, this.births, this.tombs, this.backs, this.pos] as Array<Record<string, unknown>>) delete m[n]
    // (a step like the others, or the undo steps made before it would count wrong)
    this.put(sheet, 'row', { fresh: true })
    this.hid = this.hid.having(sheet, {})
    this.stale = true
  }

  /** Two states: every insert and delete the other knows of and we do not. */
  private mergeLines(doc: DashDoc, theirs: Theirs, res: ApplyResult): void {
    this.lamport = heard(theirs.lines.clock, this.lamport)
    const steps: Array<{ sh: string; ax: AxisName; s: LineStep }> = []
    let many = false
    for (const sh of theirs.lines.sheets()) {
      const k = theirs.lines.known(sh), mine = this.lines.known(sh)
      if (k.order && (!mine.order || newer(k.order.at[0], k.order.at[1], [mine.order.at[0], mine.order.at[1]]))) steps.push({ sh, ax: 'row', s: { order: k.order, l: k.order.at[0], a: k.order.at[1] } })
      const meant = [...k.meant].filter(([id, s]) => { const m = mine.meant.get(id); return !m || newer(s.at[0], s.at[1], [m.at[0], m.at[1]]) })
      if (meant.length) steps.push({ sh, ax: 'row', s: { meant, l: 0, a: '' } })
    }
    for (const sh of theirs.lines.sheets()) for (const ax of ['row', 'col'] as const) {
      const from = theirs.lines.of(sh, ax)
      let x = this.lines.of(sh, ax)
      const take = (s: LineStep): void => { x = stepped(new Lines().with(sh, ax, x), sh, ax, s).of(sh, ax); steps.push({ sh, ax, s }) }
      const blocks = [...from.blocks.values()].filter((b) => !x.blocks.has(b.id)).sort((p, q) => p.l - q.l || (p.id < q.id ? -1 : 1))
      if (blocks.length >= DashSync.many) { take({ blocks }); many = true } else for (const block of blocks) take({ block })
      const by = new Map<string, { ids: LineRun[]; dead: boolean; l: number; a: string }>()
      // Lines that are there in the end are never taken out on the way: what is in them would go.
      // So first what stays back, then what is deleted, then what was back only for a while.
      const end = x.withAll(from), words = [...from.news_(from, true)].flatMap((m) => ('block' in m ? [] : m.dead ? [{ ...m, turn: 1 }] : end.parts(m.run).map((p) => ({ ...m, run: p.run, turn: p.live ? 0 : 2 }))))
      for (const m of words.sort((p, q) => p.turn - q.turn)) {
        const news = x.affected([m.run], m.dead, m.l, m.a)
        if (!news.length) continue
        const k = `${m.turn} ${m.l} ${m.a}`
        ;(by.get(k) ?? by.set(k, { ids: [], dead: m.dead, l: m.l, a: m.a }).get(k)!).ids.push(m.run)
      }
      for (const s of by.values()) take(s)
    }
    if (many || steps.length >= DashSync.many) this.relay(doc, steps, res)
    else for (const { sh, ax, s } of steps) {
      if ('order' in s || 'meant' in s) this.putSeat(doc, sh, s, res)
      else if ('block' in s) this.shift(doc, sh, ax, this.lines.of(sh, ax).withBlock(s.block).pos(lineId(s.block.id, 0)), s.block.n, s, res)
      else if ('ids' in s) this.mark(doc, sh, ax, s.ids, s.dead, s.l, s.a, res)
    }
  }

  private turning = false
  /** the lines as they are now, for an undo step */
  lineMark(run?: unknown): unknown {
    this.prior = null
    const back = this.turning; this.turning = false
    const began = (run as Mark | undefined)?.of === this ? (run as Mark) : { from: this.began.l, before: this.began.roots } // (of a run of typing: where it began)
    return { of: this, actor: this.actor, ...(back ? { back } : {}), upTo: { ...this.upTo }, from: began.from, l: this.lamport, before: began.before, roots: this.roots(), prior: this.priors, sure: this.wholes, n: this.done.length, sheets: this.versions.length, names: [...this.doc.sheets, ...Object.values(this.attic)].map((s) => [s.id, s.name, this.hidden(s.id)]), tables: new Map([...this.doc.sheets, ...Object.values(this.attic)].flatMap((s) => (s.kind === 'table' ? [[s.id, { columns: s.columns.map((c) => ({ id: c.id, name: c.name, type: c.type, kind: c.kind, to: c.to })), tableName: s.tableName, rids: s.rids.map((r) => [...r]) as TableSheet['rids'] }] as const] : []))) } satisfies Mark
  }
  /** when this commit began, and what the sheets were then */
  private began: { l: number; roots: Record<string, string> } = { l: 0, roots: {} }
  /** Which version of a sheet it is: the insert that put it in whole. One that an undo puts back is the
   *  version it was before (`again`), and the earlier steps are about it as they were. */
  private again = new Map<string, string>()
  private root(id: string): string { const b = this.births[shNode(id)], k = b ? `${b[0]} ${b[1]}` : ''; return this.again.get(`${id} ${k}`) ?? k }
  private roots(): Record<string, string> { return Object.fromEntries([...this.doc?.sheets ?? [], ...Object.values(this.attic)].map((s) => [s.id, this.root(s.id)] as const).filter(([, r]) => r)) }
  private marks_: Lines[] = []
  private linesAt(n: number): Lines {
    // (a mark every hundred steps, so that an undo after thousands does not make them all again)
    const from = Math.min(Math.floor(n / 100), this.marks_.length)
    let l = from ? this.marks_[from - 1] : this.first
    for (let i = from * 100; i < n; i++) {
      l = stepped(l, this.done[i].sh, this.done[i].ax, this.done[i].s)
      if ((i + 1) % 100 === 0 && this.marks_.length === (i + 1) / 100 - 1) this.marks_.push(l)
    }
    return l
  }
  /**
   * An undo step's patches for the workbook as it is now, or none: A STEP THAT CANNOT BE UNDONE WHOLE
   * IS NOT UNDONE AT ALL, and `onRefused` says so (docs/dash-collab.md §6.4). All of that is found out here,
   * before anything is written. One thing is left where it is instead: a row or column that this step put
   * in and somebody else has filled (`onKept` is told how many).
   */
  remap(doc: DashDoc, patches: Patch[], mark: unknown): Patch[] {
    this.doc = doc
    const m = (mark ?? { of: this, actor: this.actor, from: 0, l: 0, before: {}, roots: {}, n: 0, sheets: 0 }) as Mark // (from before the workbook was shared)
    this.keptNow = []
    this.halved = 0
    this.undoing = m; this.turning = !m.back
    // Plain values and looks: each cell is a thing of its own, and one that somebody else has written in stays.
    const each = patches.length > 0 && patches.every((p) => (p.op === 'setCanvasCells' || p.op === 'setCells' || p.op === 'setOverrides') && !p.whole && !('moved' in p))
    let out: Patch[] | null = patches.length && this.possible(doc, patches, m) ? this.remapped(doc, patches, m) : null
    this.renamed = null
    if (this.halved && !each) out = null
    out &&= this.beside_(doc, out, m)
    out &&= this.unclaimed(doc, out, m, each)
    out &&= this.movedSince(doc, out, m)
    out &&= this.asTypedNow(doc, out, m)
    if (each && !out?.length) out = null
    if (out) {
      const can = committableList(doc, out)
      // (a name given back: the formulas of a tab that is gone say it by themselves when it is back)
      out = can.length === out.length || patches.some(isName) ? can : null
    }
    if (!out && patches.length) {
      // (a lookup that cannot be taken back, as somebody has changed the column since: another kind shows what was in it, and does not empty it)
      for (const p of patches) if (p.op === 'setColumn' && 'kind' in p.patch && !keepsNone(p.patch as Partial<Column>) && keepsNone(tableOf(doc, p.sheet)?.columns.find((c) => c.id === p.col))) this.tookBack.set(colNode(p.sheet, p.col), false)
      // (from here on no earlier step can take it that the lines are as it left them)
      this.others = this.done.length
      // (a type that somebody else has given the column since: that one stands, and is named)
      const type = patches.flatMap((p) => { const c = p.op === 'setColumn' && p.patch.type !== undefined ? tableOf(doc, p.sheet)?.columns.find((x) => x.id === p.col) : undefined, r = c && this.reg(colNode((p as { sheet: string }).sheet, c.id), 'type'); return c && r && !c.kind && ![this.actor, m.actor].includes(byOf(r)) ? [{ column: String(c.name), type: c.type }] : [] })[0]
      this.onRefused?.(type)
    } else for (const k of this.keptNow) this.onKept?.(k)
    if (!out?.length) { this.prior = null; this.undoing = null; this.turning = false }
    return out ?? []
  }
  /** …and with its values as the columns hold them now, where somebody has changed the type of one since: they are from before that. */
  private asTypedNow(doc: DashDoc, out: Patch[], m: Mark): Patch[] {
    const own = new Set(out.flatMap((p) => (p.op === 'setColumn' ? [`${p.sheet} ${p.col}`] : p.op === 'addColumn' ? [`${p.sheet} ${p.column.id}`] : [])))
    const now = (sh: string, col: string, l: unknown[]): unknown[] => {
      const is = tableOf(doc, sh)?.columns.find((c) => c.id === col), was = m.tables?.get(sh)?.columns?.find((c) => c.id === col)
      if (!was?.type || !is || own.has(`${sh} ${col}`)) return l
      // (records as they are called now: this is an edit of now)
      const to = was.kind === 'link' && is.kind !== 'link' && was.to ? tableOf(doc, was.to) : undefined
      return l.map((v) => (to && Array.isArray(v) && v.length ? namesOf(to, recordsIn(v)) || null : keepsNone(is) ? v : Array.isArray(v) ? this.readsAs(valOf(v, [0, ''], {}), is) : readsLike(was as Column, is) ? v : this.readsAs(valOf(v, [0, ''], {}), is)))
    }
    // A type or a kind taken back: what somebody else has written in the column since is read by what it was, and stays. The step only knows what stood there then.
    const back = (sh: string, c: string): Patch[] => {
      // (how the store kept it is no matter of a shared workbook: `localOne`)
      const l = out.flatMap((p): Array<Extract<Patch, { op: 'setColumn' | 'setCells' }>> => (p.op === 'setCells' && p.sheet === sh && p.col === c ? [{ ...p, dictLen: undefined, dictWas: undefined }] : p.op === 'setColumn' && p.sheet === sh && p.col === c ? [p] : [])), t = tableOf(doc, sh), col = t?.columns.find((x) => x.id === c), d = t?.data[c]
      if (!t || !col || !d || d.enc === 'pack' || (l.length > 1 && !this.kindly(doc, sh, c, l))) return l
      const scratch = { sheets: [{ ...t, columns: [clone(col)], data: { [c]: clone(d) } }] } as unknown as DashDoc
      // (rows have come or gone since, and the values of the step are by position: then what is there now is read)
      // (the values of the step are by position, of the rows that there were: each goes to its own row, also when as many have come as have gone)
      const had = m.tables?.get(sh)?.rids, from = had && !out.some((p) => (p.op === 'insertRows' || p.op === 'deleteRows') && p.sheet === sh) ? rleExpand(had) : null, now = rleExpand(t.rids), size = (d: ColumnData): number => (d.enc === 'dict' ? d.idx.length : d.enc === 'raw' ? d.v.length : -1)
      const news = new Set<number>(), unseen = keepsNone(m.tables?.get(sh)?.columns?.find((x) => x.id === c) as Column | undefined)
      if (from && !same(from, now) && l.some((p) => p.op === 'setColumn' && p.data && size(p.data) === from.length)) { const old = new Set(from); for (const rid of now) if (!old.has(rid)) news.add(rid); l.forEach((p, i) => { if (p.op === 'setColumn' && p.data && size(p.data) === from.length) l[i] = { ...p, data: alignColumnData(p.data, from, now) } }) }
      const moved = l.some((p) => p.op === 'setColumn' && p.data && p.data.enc !== 'pack' && (rleCount(t.rids) !== (p.data.enc === 'dict' ? p.data.idx : p.data.v).length))
      if (moved && l.length === 1) return l
      try { for (const p of l) applyPatch(scratch, structuredClone(moved ? { ...p, data: undefined } : p)) } catch { return l }
      const to = (scratch.sheets[0] as TableSheet).columns[0], then = (scratch.sheets[0] as TableSheet).data[c]
      // (it is a lookup for everybody by now, and stays one: only the words go back, nothing is shown of the values)
      if (keepsNone(col) && keepsNone(to)) return l.flatMap((p): Patch[] => (p.op === 'setColumn' ? [{ ...p, data: undefined }] : []))
      // (another kind of a lookup is taken back: what was beneath is beneath again, where nobody has written since)
      if (keepsNone(to)) {
        const again = rleExpand(t.rids).flatMap((rid): Array<[number, unknown]> => { const n = rowNode(sh, rid), e0 = this.cleared.get(`${n} ${vKey(c)}`), e = e0?.r && [m.actor, this.actor].includes(byOf(e0.r)) && whenOf(e0.r) >= m.from && whenOf(e0.r) <= m.l ? e0 : undefined /* (of this very step, and not of one before it) */; if (e?.r) this.revived.set(`${n} ${vKey(c)}`, { sh, rid, c, x: e.x, r: e.r }); return e?.r && [this.reg(n, vKey(c)), this.ageOf(n, vKey(c))].some((x) => x && cmpReg(e.r!, x) === 0) ? [[rid, clone(e.x.v)]] : [] })
        return again.length ? [...l.flatMap((p): Patch[] => (p.op === 'setColumn' ? [p] : [])), { op: 'setCells', sheet: sh, col: c, rids: again.map(([rid]) => rid), v: again.map(([, v]) => v) }] : l
      }
      const on = rleExpand(t.rids).flatMap((rid, i): Array<[number, unknown]> => {
        const n = rowNode(sh, rid), r = this.cellAuth(sh, rid, vKey(c), this.rowNames(n, c)), v0 = readCell(then, i) ?? null, v = isList(to) && !Array.isArray(v0) ? this.readsAs(valOf(v0, [0, ''], {}), to) ?? null : v0
        const of = this.ageOf(n, vKey(c)) ?? r ?? [0, ''], mine = [m.actor, this.actor], step = mine.includes(byOf(of)) && whenOf(of) >= m.from && whenOf(of) <= m.l, since = !step && !!r && !!byOf(r) && !mine.includes(byOf(r)) && !(of[0] >= m.from && of[0] <= m.l), own = step || (!since && [...mine, ''].includes(of[1].split('!')[0])) || (!!r && byOf(r) === m.actor && whenOf(r) >= m.from && whenOf(r) <= m.l)
        if (news.has(rid)) return [[rid, this.readsAs(this.standing(t, c, i, rid), to) ?? null]]
        // (a lookup wrote nothing: what is beneath it is what there is. And a step that was made while the column was one has seen only that it shows nothing)
        if (v === null && (keepsNone(col) || unseen)) {
          const at = this.standing(t, c, i, rid), x = this.readsAs(at, to) ?? null
          // (another kind of a lookup, done again: it empties the column again, of what it had emptied, and not of what somebody has typed since)
          if (keepsNone(col) && m.back) return x === null || plainly(this.cleared.get(`${n} ${vKey(c)}`)?.x.v ?? null) === plainly(at.v ?? null) ? [] : [[rid, x]]
          if (x !== null) return [[rid, x]]
        }
        // (`step`: what stands there is what this very step made of a value, also when a colleague wrote over it and took that back: `whose`)
        // (`since`: somebody else's undo has put this person's own older value back there after the step, which knows only what stood there before that)
        // (it is choices by now, and was none then: what stood there then, if nobody else has written it since)
        if (!same(v, v0) && own) return [[rid, v]]
        if (!same(v, v0) || moved || (Array.isArray(v) && !isList(to))) return [[rid, this.readsAs(this.standing(t, c, i, rid), to) ?? null]]
        // (an undo of this person's has put back what was in the file, over something of somebody else's, after the step, which knows what stood over that)
        if (own && !step && r && byOf(r) === this.actor && whenOf(r) > m.l && of[1] === '' && this.under.has(`${n} ${vKey(c)}`)) { const x = this.readsAs(this.standing(t, c, i, rid), to) ?? null; return [v, this.readsAs(valOf(clone(v), [0, ''], {}), to) ?? null].some((y) => plainly(x) === plainly(y)) ? [] : [[rid, x]] } // (`1,200.5` that is kept among numbers is the 1200.5 that stands there)
        if (own) return [] // (nobody else wrote it, or this step did)
        const e = this.typedOf(n, vKey(c), r), x = this.readsAs(this.standing(t, c, i, rid), to) ?? null
        // (what stood there then, read as the column is now, is what it would show if nobody had written in it)
        const was = this.readsAs(valOf(clone(v), [0, ''], isOdd(v, typeIn(to)) ? { in: typeIn(to) } : {}), col) ?? null
        return same(x, v) || (e && same(e.v ?? null, v)) || (!keepsNone(col) && plainly(was) === plainly(readCell(d, i))) || (isList(to) !== isList(col) && plainly(x) === plainly(v)) ? [] : [[rid, x]]
      })
      if (!on.length) return l
      const p = l[0], data = l.length === 1 && p.op === 'setColumn' ? p.data : undefined, at = new Map(on)
      return data && data.enc !== 'pack' ? [{ ...p, data: { enc: 'raw', v: rleExpand(t.rids).map((rid, i) => (at.has(rid) ? at.get(rid) : readCell(data, i)) ?? null) as Array<string | number | boolean | null> } } as Patch]
        : l.length > 1 || (p.op === 'setColumn' && 'kind' in p.patch) ? [...l.map((p) => (moved && p.op === 'setColumn' ? { ...p, data: undefined } : p)), { op: 'setCells', sheet: sh, col: c, rids: on.map(([rid]) => rid), v: on.map(([, v]) => v) }] : l
    }
    // (a row goes back with what was beneath a lookup too, also where the column is another by now)
    const under = (p: Extract<Patch, { op: 'insertRows' }>, had: Extract<Patch, { op: 'insertRows' }>['values']): Pick<Extract<Patch, { op: 'insertRows' }>, 'values'> => {
      const values: Record<string, unknown[]> = { ...had }, own = new Set<string>()
      for (const c of tableOf(doc, p.sheet)?.columns ?? []) p.rids.forEach((rid, i) => {
        if ((values[c.id]?.[i] ?? null) !== null) return
        const x = this.beneath_(p.sheet, rid, c.id) ?? this.layAt(p.sheet, rid, c.id), v = !x || c.formula ? null : keepsNone(c) ? x.v ?? null : this.readsAs(x, c) ?? null
        if (v === null) return
        if (!own.has(c.id)) { own.add(c.id); values[c.id] = values[c.id] ? values[c.id].slice() : p.rids.map(() => null) } // (once: there may be fifty thousand rows)
        values[c.id][i] = clone(v)
      })
      return Object.keys(values).length ? { values } : {}
    }
    /** …and a value that was written while the column was a lookup gives way to the one before it, which the step has not seen */
    const covered = (sh: string, c: string, rid: number): unknown => {
      // (only of the very step that is taken back, whatever has come over it since: what a step before it saw was so)
      const e = this.unseen.get(`${rowNode(sh, rid)} ${vKey(c)}`)?.filter(({ r }) => [m.actor, this.actor].includes(byOf(r)) && whenOf(r) >= m.from && whenOf(r) <= m.l).pop(), col = tableOf(doc, sh)?.columns.find((x) => x.id === c)
      return e && col ? clone(keepsNone(col) ? e.x.v : this.readsAs(e.x, col)) ?? null : null
    }
    // (…and so does a column, which may have been a lookup when it was deleted)
    const deep = (p: Extract<Patch, { op: 'addColumn' }>): { data?: ColumnData } => {
      const t = tableOf(doc, p.sheet), d = p.data, c = p.column; if (!t || (c.formula && !keepsNone(c)) || d?.enc === 'pack') return {}
      let more = false
      const v = rleExpand(t.rids).map((rid, i) => {
        const is = (d && readCell(d, i)) ?? null, x = is === null || keepsNone(c) ? this.beneath_(p.sheet, rid, c.id) ?? this.layAt(p.sheet, rid, c.id) : undefined, y = x && ((keepsNone(c) ? x.v : this.readsAs(x, c)) ?? null)
        if (y === undefined || y === null || same(y, is)) return is
        more = true; return clone(y)
      })
      return more ? { data: { enc: 'raw', v } as ColumnData } : {}
    }
    const did = new Set<string>()
    return out.flatMap((p): Patch[] => {
      if ((p.op === 'setColumn' || p.op === 'setCells') && own.has(`${p.sheet} ${p.col}`) && out.some((q) => q.op === 'setColumn' && q.sheet === p.sheet && q.col === p.col && (q.data || 'kind' in q.patch))) {
        if (did.has(`${p.sheet} ${p.col}`)) return []
        did.add(`${p.sheet} ${p.col}`)
        return back(p.sheet, p.col)
      }
      return [p.op === 'setCells' ? { ...p, v: now(p.sheet, p.col, p.v).map((v, i) => { const e = this.without_(rowNode(p.sheet, p.rids[i]), vKey(p.col)); const is = tableOf(doc, p.sheet)?.columns.find((c) => c.id === p.col); return e ? (keepsNone(is) ? e.v : this.readsAs(e, is)) ?? null : v ?? covered(p.sheet, p.col, p.rids[i]) }) }
        : p.op === 'insertRows' ? { ...p, ...under(p, p.values ? Object.fromEntries(Object.entries(p.values).map(([c, l]) => [c, now(p.sheet, c, l)])) : undefined) }
        : p.op === 'addColumn' ? { ...p, ...deep(p) } : p]
    })
  }
  /**
   * …with what it puts back in its place among what is there now: a row between the rows it stood between, a
   * column too, with each value in its own row, a tab or a column that was moved after the one it stood after.
   * Null when there is no such place: what was moved is gone, or somebody else has moved it; or when lines
   * would go that a table somebody has made since stands on.
   */
  private beside_(doc: DashDoc, patches: Patch[], m: Mark): Patch[] | null {
    this.typedBack.clear()
    if (!Object.keys(this.vv).some((a) => a !== this.actor)) return patches
    // (the step was made before this state took the place of another: where its lines stood then is not known. What others typed in what it puts back goes back with it all the same)
    const other = m.of !== this
    const late = (r: Reg | undefined): boolean => !!r && r[1] !== this.actor && r[1] !== m.actor && regNewer(r, [m.l, m.actor])
    /** the rows and columns of a dataset, as they were when each patch was made and as they are by now */
    const tables = new Map<string, { then: number[]; rows: number[]; cols: string[]; was: string[] }>()
    const table = (id: string): { then: number[]; rows: number[]; cols: string[]; was: string[] } | null => {
      const t = tableOf(doc, id), h = m.tables?.get(id)
      if (!t || !h) return null
      if (!tables.has(id)) tables.set(id, { then: rleExpand(h.rids), rows: rleExpand(t.rids), cols: t.columns.map((c) => c.id), was: h.columns!.map((c) => c.id) })
      return tables.get(id)!
    }
    /** what of `old` was moved, back to its place among `now` */
    const moved = (old: string[], after: string[], now: string[], node: (id: string) => string): string[] | null => {
      const at = new Map(after.map((x, i) => [x, String(i).padStart(9, '0')])), stay = new Set(longestIncreasing(old.map((x) => at.get(x) ?? ''))), went = old.filter((_, i) => !stay.has(i)).filter((x) => now.includes(x))
      if (!went.length || went.some((x) => late(this.pos[node(x)]?.r))) return null
      const out = now.filter((x) => !went.includes(x))
      for (const x of went) {
        const i = old.indexOf(x), before = old.slice(0, i).reverse().find((y) => out.includes(y)), next = old.slice(i + 1).find((y) => out.includes(y))
        out.splice(before !== undefined ? out.indexOf(before) + 1 : next !== undefined ? out.indexOf(next) : out.length, 0, x)
      }
      return out
    }
    const news = new Set<string>(), named = new Map<string, { sheet: TableSheet; names: Map<string, string>; /** and these are gone */ had: Column[] }>()
    let out: Patch[] = []
    for (let p of patches) {
      if (other && !(ROWS_AND_COLUMNS.has(p.op) && m.tables?.has((p as { sheet: string }).sheet))) { out.push(p); continue }
      if (p.op === 'setSheet') {
        news.add(p.id)
        if (p.sheet?.kind === 'table') { const q = p.sheet as TableSheet, x = this.withTypedOn(q), had = q.columns.filter((c) => !x.sheet.columns.some((y) => y.id === c.id)); if (x.names.size || had.length) named.set(p.id, { ...x, had }); p = { ...p, sheet: x.sheet } }
      }
      const id = (p as { sheet?: unknown }).sheet, t = typeof id === 'string' && !news.has(id) ? table(id) : null
      if (p.op === 'reorderSheets' && m.names) {
        const order = moved(p.order, m.names.filter(([, , gone]) => !gone).map(([x]) => x), doc.sheets.map((s) => s.id), shNode)
        if (!order) return null
        p = { ...p, order }
      } else if (p.op === 'shiftCanvas' && p.count < 0) {
        const s = p, row = p.axis === 'row'
        if ([...judgePlacements(doc).honoured.values()].some((j) => j.at.on === s.sheet && (late(this.reg(shNode(j.table.id), 'placed')) || late(this.births[shNode(j.table.id)])) && (row ? j.rect.r0 : j.rect.c0) < s.at - s.count && (row ? j.rect.r1 : j.rect.c1) >= s.at)) return null
      } else if (t && p.op === 'reorderColumns') {
        const sh = p.sheet, order = moved(p.order, t.was, t.cols, (c) => colNode(sh, c))
        if (!order) return null
        t.was = p.order
        t.cols = order
        p = { ...p, order }
      } else if (t && p.op === 'insertRows') {
        const q = p, key = (rid: number): string => this.rowKey(q.sheet, rid), at: number[] = []
        const keys = p.rids.map(key), order = p.rids.map((_, i) => i).sort((x, y) => (keys[x] < keys[y] ? -1 : 1)), stand = t.rows.map(key)
        // (rows stand by their keys: one walk along both)
        if (stand.every((k, i) => !i || stand[i - 1] <= k)) {
          const rows: number[] = []; let j = 0
          for (const i of order) { while (j < stand.length && stand[j] <= keys[i]) rows.push(t.rows[j++]); at[i] = rows.length; rows.push(q.rids[i]) }
          t.rows = [...rows, ...t.rows.slice(j)]
        } else for (const i of order) {
          const k = keys[i]
          let n = t.rows.findIndex((r) => key(r) > k)
          if (n < 0) n = t.rows.length
          at[i] = n
          t.rows.splice(n, 0, q.rids[i])
        }
        // (the dataset has been put in whole since it had these rows, and nothing is left of their keys: each stands
        // after the row that it stood after)
        const from = this.base[q.sheet], bare = q.rids.map((rid) => this.rpos[rowNode(q.sheet, rid)] === undefined && !(from && rleHas(from, rid)))
        if (bare.some(Boolean)) {
          const then = t.then.slice(), lone = new Set(q.rids.filter((_, i) => bare[i])), have = new Set(t.rows.filter((r) => !lone.has(r))), after = new Map<number, number[]>()
          q.rids.map((rid, i) => [q.at?.[i] ?? then.length, rid] as const).sort((x, y) => x[0] - y[0]).forEach(([n, rid]) => then.splice(n, 0, rid))
          let last = -1
          for (const rid of then) if (have.has(rid)) last = rid; else if (lone.has(rid)) (after.get(last) ?? after.set(last, []).get(last)!).push(rid)
          t.rows = [...after.get(-1) ?? [], ...t.rows.flatMap((r) => (have.has(r) ? [r, ...after.get(r) ?? []] : []))]
          const now = new Map(t.rows.map((r, i) => [r, i]))
          q.rids.forEach((rid, i) => { at[i] = now.get(rid)! })
        }
        p = this.withTyped(p, t.cols)
        p.rids.map((rid, i) => [q.at?.[i] ?? t.then.length, rid]).sort((x, y) => x[0] - y[0]).forEach(([n, rid]) => t.then.splice(n, 0, rid))
        p = { ...p, at, ...(p.overrides ? { overrides: Object.fromEntries(Object.entries(p.overrides).filter(([k]) => t.cols.includes(k.slice(0, k.indexOf(':'))))) } : {}) }
      } else if (t && p.op === 'deleteRows') {
        const gone = new Set(p.rids)
        t.then = t.then.filter((r) => !gone.has(r))
        t.rows = t.rows.filter((r) => !gone.has(r))
      } else if (t && p.op === 'addColumn') {
        const sh = p.sheet, o = this.pos[colNode(sh, p.column.id)]?.o, n = o === undefined ? -1 : t.cols.findIndex((c) => (this.pos[colNode(sh, c)]?.o ?? '') > o), at = o === undefined ? Math.min(p.at ?? t.cols.length, t.cols.length) : n < 0 ? t.cols.length : n
        const level = t.then.length === t.rows.length && t.then.every((r, i) => r === t.rows[i]), here = new Set(t.rows)
        const away: { rids: number[]; v: unknown[]; cells: Record<string, CellOverride> } = { rids: [], v: [], cells: {} }
        if (!level && p.data) { const d = p.data; t.then.forEach((rid, i) => { const v = readCell(d, i); if (!here.has(rid) && v !== null && v !== undefined) { away.rids.push(rid); away.v.push(v) } }) }
        const stay = Object.entries(p.overrides ?? {}).filter(([k, c]) => { const is = here.has(Number(k.slice(k.indexOf(':') + 1))); if (!is) away.cells[k] = c; return is })
        t.was.splice(p.at ?? t.was.length, 0, p.column.id)
        t.cols.splice(at, 0, p.column.id)
        p = { ...p, at, ...(level || !p.data ? {} : { data: alignColumnData(p.data, t.then, t.rows) }), ...(p.overrides ? { overrides: Object.fromEntries(stay) } : {}), ...(away.rids.length || Object.keys(away.cells).length ? { away } : {}) }
        // (its name, its formula and the rest, when somebody else has changed them while it was gone)
        const node = colNode(sh, p.column.id), next = { ...p.column } as unknown as Record<string, unknown>
        for (const [k, e] of Object.entries(this.stash[node] ?? {})) { const r = this.reg(node, k); if (r && r[1] !== this.actor && cmpReg(e.r, r) === 0 && !isVKey(k)) { const v = k === 'formula' ? this.inward(node, k, e.v) : clone(e.v); if (!same(v ?? null, next[k] ?? null)) this.grew.set(node, this.lamport); if (v === undefined || v === null) delete next[k]; else next[k] = v } }
        p = this.withTypedIn({ ...p, column: next as unknown as Column, ...(p.data ? { data: this.readBy(p.data, p.column, next as unknown as Column) } : {}) }, t.rows)
      } else if (t && p.op === 'removeColumn') {
        const c = p.col
        t.cols = t.cols.filter((x) => x !== c)
        t.was = t.was.filter((x) => x !== c)
      } else if (t && p.op === 'setOverrides' && patches.some((q) => q.op === 'insertRows' || q.op === 'addColumn')) {
        // (the corrections of a row or a column that this step puts back, where the other of the two is gone)
        const q = p, on = p.keys.map((k) => t.rows.includes(Number(k.slice(k.indexOf(':') + 1))) && t.cols.includes(k.slice(0, k.indexOf(':'))))
        const cells = Object.fromEntries(p.keys.flatMap((k, i) => (!on[i] && q.v[i] ? [[k, q.v[i]!] as const] : [])))
        const col = [...out].reverse().find((x) => x.op === 'addColumn' && x.sheet === q.sheet) as Extract<Patch, { op: 'addColumn' }> | undefined
        if (col && Object.keys(cells).length) out[out.indexOf(col)] = { ...col, away: { rids: col.away?.rids ?? [], v: col.away?.v ?? [], cells: { ...col.away?.cells, ...cells } } }
        if (!on.some((x) => x)) continue
        const typed = (k: string, c: CellOverride | null | undefined): CellOverride | null | undefined => { const x = this.typedBack.get(`${q.sheet} ${k}`); return x ? ovMerge(c ?? undefined, x[0], x[1]) : c }
        p = { ...p, keys: p.keys.filter((_, i) => on[i]), v: p.v.map((c, i) => typed(q.keys[i], c)).filter((_, i) => on[i]) }
      }
      out.push(p)
    }
    // …and what a colleague has renamed meanwhile is called that, in all that this step puts back, and what they deleted is `#REF!`
    if (named.size) {
      const shown = this.names(), called = (id: string, c: Column): Column => { const n = named.get(id)?.names.get(c.id); return n === undefined ? c : { ...c, name: n } }
      const by = (now: boolean): SheetNames => [...named].reduce((l, [id, x]) => asTable(l, x.sheet, now ? x.sheet.columns.map((c) => called(id, c)) : [...x.sheet.columns, ...x.had]), shown)
      out = this.reworded(out, m, by(false), by(true)).map((p) => (p.op === 'setSheet' && named.has(p.id) && p.sheet?.kind === 'table' ? { ...p, sheet: { ...p.sheet, columns: p.sheet.columns.map((c) => called(p.id, c)) } } : p))
    }
    return out
  }
  /** (by `<sheet> <column>:<row>`: the correction, and which halves of it) */
  private typedBack = new Map<string, [CellOverride | null, number]>()
  // What a colleague typed in a row, a column or a dataset while it was gone goes back with it.
  private withTyped(p: Extract<Patch, { op: 'insertRows' }>, cols: string[]): Extract<Patch, { op: 'insertRows' }> {
    const values: Record<string, unknown[]> = { ...p.values }, over: Record<string, CellOverride> = { ...p.overrides }
    p.rids.forEach((rid, i) => {
      const n = rowNode(p.sheet, rid)
      for (const [k, e] of Object.entries(this.stash[n] ?? {})) {
        const col = keyCol(k), r = this.reg(n, k)
        if (!cols.includes(col) || !r || r[1] === this.actor || cmpReg(e.r, r) !== 0) continue
        // (an undo of theirs put an older value back there, and they had not heard of what this person typed: that stands)
        const own = isVKey(k) ? this.mine.get(`${n} ${k}`) : undefined
        if (own && regNewer(own.x.r, this.ageOf(n, k) ?? r)) continue
        if (isVKey(k)) { const l = (values[col] ?? p.rids.map(() => null)).slice(), v = this.readsAs(e as Val, tableOf(this.doc, p.sheet)?.columns.find((c) => c.id === col)) ?? null; if (!same(l[i] ?? null, v)) this.grew.set(n, this.lamport); l[i] = clone(v); values[col] = l; continue }
        const at = `${col}:${rid}`, c = ovMerge(over[at], e.v ? this.cx().decCell(e.v as CellOverride, p.sheet).cell : null, oHalf(k))
        if (!same(c ?? null, over[at] ?? null)) this.grew.set(n, this.lamport)
        if (c) over[at] = c; else delete over[at]
        this.typedBack.set(`${p.sheet} ${at}`, [c, (this.typedBack.get(`${p.sheet} ${at}`)?.[1] ?? 0) | oHalf(k)])
      }
    })
    return { ...p, values, ...(Object.keys(over).length ? { overrides: over } : {}) }
  }
  /** the values of a column that was given another type, or made choices, while it was away */
  private readBy(d: ColumnData, was: Column, is: Column): ColumnData {
    if (d.enc === 'pack' || keepsNone(is) || readsLike(was, is)) return d
    return { enc: 'raw', v: Array.from({ length: (d.enc === 'dict' ? d.idx : d.v).length }, (_, i) => { const v = readCell(d, i); return this.readsAs(valOf(clone(v), [0, ''], isOdd(v, typeIn(was)) ? { in: typeIn(was) } : {}), is) ?? null }) as Array<string | number | boolean | null> }
  }
  private withTypedIn(p: Extract<Patch, { op: 'addColumn' }>, rows: number[]): Extract<Patch, { op: 'addColumn' }> {
    const c = p.column.id, late = [...this.pending[colNode(p.sheet, c)] ?? []]
    // (and what came with a row that was put in while the column was gone)
    rows.forEach((rid, i) => {
      const st = this.stash[rowNode(p.sheet, rid)], e = st?.[vKey(c)]
      // (a cell that they have emptied, too: what stood there before went back with the age of that, and was the later of the two for everybody)
      const n = rowNode(p.sheet, rid), emptied = !!e && e.v === null && cmpReg(this.reg(n, vKey(c)) ?? [0, ''], e.r) === 0
      if (!e || e.v === undefined || (e.v === null && !emptied) || e.r[1] === this.actor || e.r[0] <= 0 || !p.data) return
      if (!same(readCell(p.data, i) ?? null, this.readsAs(e as Val, p.column) ?? null)) late.push(...cellOps({ a: e.r[1], s: 0, l: e.r[0], sh: p.sheet }, c, [[rid, e as Val]]))
    })
    if (!late.length) return p
    // (what came with a row, and what somebody typed there since: the later one stands)
    late.sort((x, y) => x.l - y.l || (x.a < y.a ? -1 : x.a > y.a ? 1 : 0))
    this.grew.set(colNode(p.sheet, p.column.id), this.lamport)
    const sheet = { id: p.sheet, name: tableOf(this.doc, p.sheet)?.name ?? '', kind: 'table', columns: [p.column], rids: rleCompress(rows), nextRid: 0, steps: [], data: p.data ? { [p.column.id]: p.data } : {}, cells: p.overrides ?? {} } as unknown as TableSheet, to = this.typedOn(sheet, late.filter((o) => o.op === 'cell' || o.op === 'ovr'), [], tableOf(this.doc, p.sheet)?.columns).sheet
    return { ...p, ...(p.data ? { data: to.data[p.column.id] } : {}), ...(Object.keys(to.cells ?? {}).length ? { overrides: to.cells } : {}) }
  }
  /** …and what a colleague did to the dataset itself: rows and columns put in or deleted, a formula, a type. `names`:
   *  the columns they renamed, which is done after it, as any new name. */
  private withTypedOn(s: TableSheet): { sheet: TableSheet; names: Map<string, string> } {
    const late = [...this.pending[shNode(s.id)] ?? [], ...s.columns.flatMap((c) => this.pending[colNode(s.id, c.id)] ?? [])].filter((o) => o.a !== this.actor), gone = s.columns.filter((c) => this.dead(colNode(s.id, c.id)))
    if (!late.length && !gone.length) return { sheet: s, names: new Map() }
    this.grew.set(s.id, this.lamport)
    return this.typedOn(s, late.sort((x, y) => x.l - y.l || (x.a < y.a ? -1 : 1)), gone.map((c) => c.id))
  }
  /** the places that rows had when a spreadsheet was made of their dataset: what a colleague puts in meanwhile says its own by them */
  private keyed = new Map<string, { base?: TableSheet['rids']; rpos: Record<string, string> }>()
  private placesOf(s: TableSheet): Map<number, string> {
    const k = this.keyed.get(s.id), n = k?.base ? rleCount(k.base) : 0, rids = rleExpand(s.rids)
    return new Map(rids.map((rid, i) => { const at = k?.base ? rleIndex(k.base, rid) : -1; return [rid, k?.rpos[rowNode(s.id, rid)] ?? (at >= 0 ? spreadKey(at, n) : spreadKey(i, rids.length))] }))
  }
  /** What this person has put back by an undo, when, and what they had heard of by then. An edit from before that, which
   *  arrives only now, is about what was put back, and is made again in this person's name (`returned`). */
  private gave = new Map<string, Gave>()
  private giving: Gave | null = null
  private gives_(n: string, r: Reg): void { if (this.undoing) this.gave.set(n, this.giving = { r, l: r[0], hv: this.giving?.hv ?? this.heardOf().hv }) }
  private late: Array<{ op: Op; g: Gave }> = []
  /**
   * WHAT I TYPED, AND WHAT SOMEBODY WHO HAD NOT HEARD OF IT HAS COVERED, I WRITE AGAIN. A row, a column or a dataset that is put back comes with what was in it when it
   * went, and is newer than what was typed meanwhile. Each window looks after what its own person typed, and only there: as an edit as old as it was, into what is there by now, and
   * never over what somebody else has typed. So it comes to rest. What they had heard of, they have put there on purpose.
   */
  private mine = new Map<string, { x: Val; s: number }>()
  /** by row, column or dataset: who put it in last, and how far they had heard */
  private knew = new Map<string, { r: Reg; hv: Record<string, number> }>()
  private look = false
  private isMine(o: CellOp | RinsOp, col: string): void {
    const own = o.op === 'cell' && o.from ? writtenAt(o, o.rids.length) : null
    o.rids.forEach((rid, i) => {
      const at = `${rowNode(o.sh, rid)} ${vKey(col)}`, r = own?.[i] ?? [o.l, o.a] as Reg
      this.mine.delete(at)
      // (what was in a row that this person had put back is as old as that, and nobody's typing)
      if (own && [rowNode(o.sh, rid), colNode(o.sh, col), shNode(o.sh)].some((n) => { const e = this.knew.get(n); return !!e && cmpReg(e.r, r) === 0 })) return
      if (this.selves.has(r[1]) || r[1] === this.actor) this.mine.set(at, { x: asOf(this.inOp(o, col, i), r), s: o.s })
    })
    for (const k of this.mine.keys()) { if (this.mine.size <= MINE_KEPT) break; this.mine.delete(k) }
  }
  /** (`Seen`, clash.ts) */
  *ownWritten(): Iterable<{ sheet: string; col: string; rid: number; v: unknown; r: Reg; s: number }> { for (const [at, m] of this.mine) { const i = at.indexOf(' '), n = at.slice(0, i); yield { sheet: nodeSheet(n), col: keyCol(at.slice(i + 1)), rid: Number(nodeTail(n)), v: m.x.v, r: m.x.r, s: m.s } } }
  nowAt(p: { sheet: string; col?: string; rid?: number; key?: string }): { v: unknown; f?: string; r: Reg | undefined; at?: string } | undefined {
    const s = this.doc.sheets.find((x) => x.id === p.sheet)
    if (p.key !== undefined) { const at = s?.kind === 'canvas' ? this.cx().addr(p.sheet, p.key) : null, c = at === null ? undefined : (s as CanvasSheet).cells[at]; return at === null ? undefined : { v: c?.v, ...(c?.f !== undefined ? { f: c.f } : {}), r: this.reg(shNode(p.sheet), cvKey(p.key)), at } }
    const c = s?.kind === 'table' ? s.columns.find((x) => x.id === p.col) : undefined
    if (!c || s?.kind !== 'table') return undefined
    if (p.rid === undefined) return { v: c.name, r: this.reg(colNode(p.sheet, c.id), 'name') }
    const i = rleIndex(s.rids, p.rid), n = rowNode(p.sheet, p.rid), k = vKey(c.id)
    return i < 0 || c.formula ? undefined : { v: s.data[c.id] ? readCell(s.data[c.id], i) : null, r: this.ageOf(n, k) ?? this.cellAuth(p.sheet, p.rid, k, this.rowNames(n, c.id)) }
  }
  /** who this person was when the file was open before */
  private selves = new Set<string>()
  private mineDue: unknown[] | null = null
  private isStill(at: string, m: { x: Val }): boolean { const i = at.indexOf(' '), n = at.slice(0, i), k = at.slice(i + 1), t = tableOf(this.doc, nodeSheet(n)), r = this.cellAuth(nodeSheet(n), Number(nodeTail(n)), k, this.rowNames(n, keyCol(k))), o = this.ageOf(n, k) ?? r; return !!t && t.columns.some((c) => c.id === keyCol(k)) && rleHas(t.rids, Number(nodeTail(n))) && !!o && ((o[0] === m.x.r[0] && o[1].split('!')[0] === m.x.r[1]) || this.cameBackWith(n, k, o, m.x)) }
  /** (it is there with a row that this person's own undo has put back: it is as old as that now, and what they typed there still) */
  private cameBackWith(n: string, k: string, o: Reg, x: Val): boolean { const b = this.births[n], t = tableOf(this.doc, nodeSheet(n)), c = keyCol(k); return !!b && cmpReg(b, o) === 0 && !regNewer(x.r, b) && (b[1] === this.actor || this.selves.has(b[1])) && !!t?.data[c] && plainly(readCell(t.data[c], rleIndex(t.rids, Number(nodeTail(n))))) === plainly(this.readsAs(x, t.columns.find((y) => y.id === c))) }
  /** For this person's own file and nothing else (session.ts `stampInto`): not for a state that is sent, an invitation or any other copy. */
  mineOut(): { mine?: SyncStateJSON['mine'] } {
    const by = new Map<string, { h: [string, string, number, string, number]; l: number[] }>()
    for (const [at, m] of this.mine) if (this.isStill(at, m)) { const i = at.indexOf(' '), n = at.slice(0, i), c = keyCol(at.slice(i + 1)), h: [string, string, number, string, number] = [nodeSheet(n), c, m.x.r[0], m.x.r[1], m.s], k = h.join(' '); (by.get(k) ?? by.set(k, { h, l: [] }).get(k)!).l.push(Number(nodeTail(n))) }
    return by.size ? { mine: [...by.values()].map(({ h, l }) => [...h, rleCompress(l.sort((p, q) => p - q))]) } : {}
  }
  private mineIn(doc: DashDoc): void {
    let left = MINE_KEPT
    for (const e of this.mineDue ?? []) {
      const [sh, c, l, a, s, rids] = Array.isArray(e) ? e as unknown[] : [], t = typeof sh === 'string' ? tableOf(doc, sh) : undefined
      if (!t || typeof c !== 'string' || !t.data[c] || !isStamp([l, a], MAX_L) || typeof a !== 'string' || !Number.isSafeInteger(s) || !Array.isArray(rids)) continue
      this.selves.add(a)
      for (const run of rids as unknown[]) { const [x, k] = Array.isArray(run) ? run as unknown[] : []; if (Number.isSafeInteger(x) && Number.isSafeInteger(k)) for (let j = 0; j < (k as number) && left-- > 0; j++) {
        const rid = (x as number) + j, i = rleIndex(t.rids, rid), at = `${rowNode(t.id, rid)} ${vKey(c)}`, m = i < 0 ? null : { x: asOf(this.standing(t, c, i, rid), [l as number, a]), s: s as number }
        if (m && this.isStill(at, m)) this.mine.set(at, m)
      } }
    }
    this.mineDue = null
  }
  private putBack(n: string, op: InsOp | RinsOp): void { if (op.hv && !(this.knew.get(n) && regNewer(this.knew.get(n)!.r, [op.l, op.a]))) this.knew.set(n, { r: [op.l, op.a], hv: op.hv }); if (op.a !== this.actor && this.mine.size) this.look = true }
  /** (of what is there by that very insert) */
  private knewOut(): { knew?: SyncStateJSON['knew'] } {
    const by = new Map<string, [number, string, Record<string, number>, string[]]>()
    for (const [n, e] of this.knew) { const b = this.births[n]; if (!b || cmpReg(b, e.r) !== 0) { this.knew.delete(n); continue } const k = e.r.join(' '); (by.get(k) ?? by.set(k, [e.r[0], e.r[1], e.hv, []]).get(k)!)[3].push(n) }
    return by.size ? { knew: [...by.values()].slice(-500) } : {}
  }
  private knewIn(l: unknown): void {
    for (const e of Array.isArray(l) ? l.slice(-500) as unknown[] : []) {
      const [l_, a, hv, nodes] = Array.isArray(e) ? e as unknown[] : []
      if (!isStamp([l_, a], MAX_L) || !isHeard(hv) || !Array.isArray(nodes)) continue
      for (const n of nodes as unknown[]) if (typeof n === 'string' && !isUnsafeKey(n) && !(this.knew.get(n) && !regNewer([l_ as number, a as string], this.knew.get(n)!.r))) this.knew.set(n, { r: [l_ as number, a as string], hv: hv as Record<string, number> })
    }
  }
  private mineAgain(doc: DashDoc): void {
    this.look = false
    for (const [at, m] of this.mine) {
      const i = at.indexOf(' '), n = at.slice(0, i), k = at.slice(i + 1), sh = nodeSheet(n), rid = Number(nodeTail(n)), c = keyCol(k), t = tableOf(doc, sh), col = t?.columns.find((x) => x.id === c)
      if (!t || !col || col.formula || !t.data[c] || !rleHas(t.rids, rid)) continue
      const x = this.reg(n, k), since = [n, colNode(sh, c), shNode(sh)], o = this.ageOf(n, k) ?? x
      const over = since.filter((y) => (y !== n || this.rowNames(n, c)) && this.births[y] && regNewer(this.births[y], m.x.r)).sort((p, q) => cmpReg(this.births[q], this.births[p]))[0]
      if (x && o && !(over && regNewer(this.births[over], x))) {
        const same_ = o[0] === m.x.r[0] && o[1].split('!')[0] === m.x.r[1]
        if (same_) continue
        if (regNewer(o, m.x.r)) continue // (somebody has typed there since. They may take it back, and have not heard of this)
      } else if (o && regNewer([o[0], o[1].split('!')[0]], m.x.r)) continue // (somebody typed there later, or this person did in another window, and it came back with the row)
      else if (!over || this.births[over][1] === this.actor || this.births[over][1] === m.x.r[1]) continue
      else {
        // (a dataset that is put in again may be another version of it, on purpose. A row or a column is only ever put back: who had heard of this edit, and has an older
        // value in it, had it from a state that says nothing of what is deleted)
        const e = this.knew.get(over), hv = e && cmpReg(e.r, this.births[over]) === 0 ? e.hv : undefined
        if (!hv || (over[0] === 's' && (hv[m.x.r[1]] ?? 0) >= m.s) || plainly(this.readsAs(m.x, col)) === plainly(readCell(t.data[c], rleIndex(t.rids, rid)))) continue
      }
      for (const op of cellOps({ a: m.x.r[1], s: m.s, l: m.x.r[0], sh }, c, [[rid, m.x]])) this.late.push({ op, g: { r: [0, ''], l: 0, hv: {}, mine: true } })
    }
  }
  /** Rows that this person put in with values (an undo of a delete, above all), and the number of the edit. */
  private putIn: Array<{ sh: string; rids: number[]; s: number }> = []
  /** …and rows that came after a column which was put in without them, by this person or into this person's copy */
  private cameBack = new Set<string>()
  /**
   * ROWS THAT CAME BACK AND A COLUMN PUT IN ANEW, by two people who had not heard of each other. A column that is put in (it
   * was given another type, or its delete was undone) says all that is in it, and its author did not have those rows: they
   * were empty in it, for everybody. So whoever sees that both are true writes what was there again, as an edit of now
   * (`returned`): the one who put the rows in, when the column arrives, and the author of the column, when the rows do.
   */
  private handBack(t: TableSheet, col: Column, stamp: Reg, heard: Record<string, number>): void {
    const l = this.putIn.filter((x) => x.sh === t.id && x.s > (heard[this.actor] ?? 0))
    if (!l.length) return
    const at = new Map(rleExpand(t.rids).map((rid, i) => [rid, i])), d = t.data[col.id], vals: Array<[number, Val]> = [], key = vKey(col.id)
    for (const rid of new Set(l.flatMap((x) => x.rids))) {
      const i = at.get(rid), node = rowNode(t.id, rid)
      if (i === undefined) continue
      const was = this.cellAuth(t.id, rid, key, this.rowNames(node, col.id)), ent = this.stash[node]
      if (was && !regNewer(was, stamp)) { const x = d ? this.standing(t, col.id, i, rid) : ent?.[key] as Val | undefined; if (x) vals.push([rid, x]) }
      const k = `${col.id}:${rid}`, c = t.cells?.[k]
      for (const [half, m] of [[oKey(col.id), 1], [oPKey(col.id), 2]] as const) {
        const reg = this.reg(node, half), v = c ? this.kept(node, half, c) : ent?.[half]?.v
        if (v && reg && !regNewer(reg, stamp) && halfOf(m === 1 ? 'g' : 'p', v)) this.late.push({ op: { a: reg[1], s: 0, l: reg[0], op: 'ovr', sh: t.id, keys: [k], v: [clone(v) as CellOverride], m: [m], from: [[2, ...this.ageAt(node, half)]] } as OvrOp, g: { r: stamp, l: stamp[0], hv: {} } })
      }
    }
    this.again_(t, col.id, stamp, vals)
  }
  private again_(t: TableSheet, col: string, cb: Reg, vals: Array<[number, Val]>): void {
    for (const op of cellOps({ a: cb[1], s: 0, l: 0, sh: t.id }, col, vals.filter(([, x]) => x.v !== null && x.v !== undefined))) this.late.push({ op, g: { r: cb, l: cb[0], hv: {}, of: new Map(vals.map(([rid, x]) => [`${rowNode(t.id, rid)} ${vKey(col)}`, x.r])) } })
  }
  /** the columns that the step at hand makes something else of */
  private remade: Set<string> | null = null
  /** the rows and columns that the step at hand deletes */
  private goes: Set<string> | null = null
  /** Values whose stamp is newer than they are, as somebody put them back or made them again (`from`): stamp and age, by register. */
  private aged = new Map<string, { r: Reg; o: Reg }>()
  private dated(op: Op): void {
    if (!op.from) return
    const l = placesIn(op), at = writtenAt(op, l.length)
    const own = op.op === 'cell' && op.on ? stampsOf(op) : null
    l.forEach(([n, k], i) => { const x = this.reg(n, k); if (x && cmpReg(x, own ? own[i] : [op.l, op.a]) === 0) this.aged.set(`${n} ${k}`, { r: x, o: at[i] }) })
  }
  /** by stamp, for this person's own edits: how old the values were that they took the place of */
  private was_ = new Map<string, { op: Op; from: NonNullable<OpBase['from']>; n: number; gone: boolean; undo: boolean }>()
  private wasSize = 0
  /** by edit, for as long as one step is made: its cells may be of several, in turns, and to build it for each cell anew took a minute at 16,000 rows */
  private tookAt = new Map<string, Map<string, Reg>>()
  /** a delete that was made again: as old as the one it repeats */
  private buried(n: string, op: Op): void { const d = this.tombs[n]; if (d && cmpReg(d, [op.l, op.a]) === 0) this.aged.set(`${n} \u2020`, { r: d, o: writtenAt(op, 1)[0] }) }
  /** Is this column or row deleted only because an earlier edit than this one was made again? */
  private tooLate(n: string, op: Op): boolean { const d = this.tombs[n], x = this.aged.get(`${n} \u2020`); return !!d && !!x && cmpReg(x.r, d) === 0 && !newer(op.l, op.a, d) && regNewer([op.l, op.a], x.o) }
  /** What such a delete took away: its author may take it back, and had not heard of all of it. */
  private away = new Map<string, Op[]>()
  private keepAway(doc: DashDoc, op: DelOp | RdelOp): void {
    const sh = op.op === 'del' ? nodeSheet(op.n) : op.sh, t = tableOf(doc, sh)
    if (!t) return
    const col = op.op === 'del' ? nodeTail(op.n) : undefined, base = { a: this.actor, s: 0, l: 0, sh, re: 1 as const }
    const put = (key: string, cols: string[], rows: Array<[number, number]>): void => {
      const l: Op[] = [], on = new Set(rows.map(([rid]) => rid))
      for (const c of cols) {
        const v = rows.flatMap(([rid, i]) => { const x = this.standing(t, c, i, rid); return x.v === null || x.v === undefined ? [] : [[rid, x] as const] })
        l.push(...cellOps(base, c, v, (x) => this.ageAt(rowNode(sh, x), vKey(c))))
      }
      const keys = Object.keys(t.cells ?? {}).filter((k) => { const i = k.indexOf(':'); return cols.includes(k.slice(0, i)) && on.has(Number(k.slice(i + 1))) })
      if (keys.length) l.push({ ...base, op: 'ovr', keys, v: keys.map((k) => this.bothHalves(sh, k, t.cells![k])), m: keys.map(() => 3), from: runsOf(placesIn({ op: 'ovr', sh, keys } as unknown as Op).map(([n, k]) => this.ageAt(n, k))) })
      this.away.set(key, l)
    }
    const rids = rleExpand(t.rids).map((x, i): [number, number] => [x, i])
    if (op.op === 'del') { if (t.columns.some((c) => c.id === col)) put(op.n, [col!], rids) } else for (const x of rids.filter(([y]) => op.rids.includes(y))) put(rowNode(sh, x[0]), t.columns.map((c) => c.id), [x])
  }
  private bothHalves(sh: string, k: string, c: CellOverride): CellOverride | null { const col = k.slice(0, k.indexOf(':')), n = rowNode(sh, Number(k.slice(col.length + 1))); return ovMerge(this.kept(n, oKey(col), c) as CellOverride, this.kept(n, oPKey(col), c) as CellOverride, 2) }
  private agesOut(): Pick<SyncStateJSON, 'ages'> {
    const by = new Map<string, { sh: string; k: string; r: Reg; l: Array<[number, Reg]> }>()
    for (const [at, { r, o }] of this.aged) {
      const i = at.indexOf(' '), n = at.slice(0, i), k = at.slice(i + 1), x = n[0] === 'r' && k[1] === NS ? this.reg(n, k) : undefined
      if (!x || cmpReg(x, r) !== 0) continue
      const sh = nodeSheet(n), key = `${sh} ${k} ${r[0]} ${r[1]}`, g = by.get(key) ?? { sh, k, r, l: [] }
      by.set(key, g)
      g.l.push([Number(nodeTail(n)), o])
    }
    const ages = [...by.values()].map((g): NonNullable<SyncStateJSON['ages']>[number] => { g.l.sort((x, y) => x[0] - y[0]); return [g.sh, g.k, g.r[0], g.r[1], rleCompress(g.l.map(([x]) => x)), runsOf(g.l.map(([, o]) => o))] })
    return ages.length ? { ages } : {}
  }
  /** of a state or a file: only where the register has that stamp here (and so not more than there are registers) */
  private agesIn(ages: unknown): void {
    this.eachAge(ages, this.regs, (n, k, x, o) => { const r = this.reg(n, k); if (r && cmpReg(r, x) === 0) this.aged.set(`${n} ${k}`, { r, o }) })
  }
  /** (whoever sent it: what is no age is left out, and no more is read than there are registers, `of`) */
  private eachAge(ages: unknown, of: SyncStateJSON['regs'] | undefined, f: (n: string, k: string, r: Reg, o: Reg) => void): void {
    if (!Array.isArray(ages) || !ages.length) return
    let steps = 0, most = 0
    for (const m of Object.values(of ?? {})) most += Object.keys(m ?? {}).length
    for (const x of ages) {
      const [sh, k, l, a, rids, from] = Array.isArray(x) ? x as unknown[] : []
      if (typeof sh !== 'string' || typeof k !== 'string' || !/^[voq]\u001f/.test(k) || !Number.isSafeInteger(l) || typeof a !== 'string' || !Array.isArray(rids) || !Array.isArray(from)) continue
      const times = from.filter((t): t is [number, number, string] => Array.isArray(t) && Number.isSafeInteger(t[0]) && t[0] > 0 && Number.isSafeInteger(t[1]) && t[1] <= (l as number) && typeof t[2] === 'string')
      let i = 0, left = times[0]?.[0] ?? 0
      for (const run of rids as unknown[]) {
        const [start, count] = Array.isArray(run) ? run as unknown[] : []
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(count)) continue
        for (let j = 0; j < (count as number) && i < times.length; j++) {
          if (++steps > most) return
          f(rowNode(sh, (start as number) + j), k, [l as number, a], [times[i][1], times[i][2]])
          if (--left <= 0) left = times[++i]?.[0] ?? 0
        }
      }
    }
  }
  private ageOf(n: string, k: string): Reg | undefined { const x = this.reg(n, k), a = x && this.aged.get(`${n} ${k}`); return a && cmpReg(a.r, x) === 0 ? a.o : undefined }
  /** how old the value in this register is (nobody wrote it: before everything) */
  private ageAt(n: string, k: string): Reg { return this.ageOf(n, k) ?? this.reg(n, k) ?? [0, ''] }
  /** …of a value in the document. (What came back with a row that somebody has put back is not as old as that, but as it was: or who typed there before would find it newer) */
  private ageHere(n: string, k: string, rid: number): Reg {
    const o = this.ageOf(n, k), r = o ?? this.cellAuth(nodeSheet(n), rid, k, this.rowNames(n, keyCol(k))), e = this.knew.get(n)
    return r && e && cmpReg(e.r, r) === 0 ? this.reg(n, k) ?? [0, ''] : r ?? [0, '']
  }
  /** …and how old the one is that it took the place of, which an undo of that edit puts back */
  private beforeIt(n: string, k: string): Reg { const x = this.reg(n, k); return (x && this.took(x, n, k)) ?? this.ageAt(n, k) }
  /** WHAT IS BENEATH A VALUE OF THIS PERSON'S: what somebody else typed who had not heard of it, and which is the older of the two. It is what stands there without theirs. */
  private beneath = new Map<string, Val & { o: Reg }>()
  private under_(n: string, k: string, x: Val, o: Reg): void {
    const at = `${n} ${k}`, r = this.reg(n, k), had = this.beneath.get(at)
    if (r && byOf(r) === this.actor && !(had && regNewer(had.r, x.r))) this.beneath.set(at, { ...clone(x), o })
  }
  /** …and if what stands there is an undo of theirs, which put back something older than that: they had not heard of it, and write it again (the writer may have closed by now) */
  private unheard(n: string, k: string, x: Val, o: Reg, op: CellOp): void {
    const r = this.reg(n, k), old = this.ageOf(n, k)
    if (op.re || !r || (r[1] !== this.actor && !this.selves.has(r[1])) || !old || !regNewer(o, old) || byOf(o) === this.actor || this.withdrawn.has(op.sh, op.col, Number(nodeTail(n)), o)) return
    const [one] = cellOps({ a: o[1], s: op.s, l: o[0], sh: op.sh }, op.col, [[Number(nodeTail(n)), asOf(x, o)]])
    this.late.push({ op: one, g: { r: [0, ''], l: 0, hv: {}, mine: true } })
  }
  /** Is it an undo that is taken back at the moment? */
  private again__(n: string, k: string): boolean { const x = this.reg(n, k), m = this.undoing; return !!x && !!m && !!this.was_.get(x.join(' '))?.undo && x[0] >= m.from && x[0] <= m.l }
  /**
   * WHAT WAS TAKEN BACK BY WHO WROTE IT, by cell and stamp, and what stands there instead. Somebody who had not heard of that may bring it in again, as
   * a value of that age (a column given back with all that was in it): every copy that has heard of the undo reads what stands instead, so nobody has to write it.
   */
  private withdrawn = new Undone((op, i) => this.inOp(op, op.col, i))
  /** …and the cells that are still to be looked at (`all`: every one of these, as after a merge) */
  private unsaid: Array<{ sh: string; col: string; rids: readonly number[] }> = []
  private sweep = false
  private takesBack(op: CellOp): void {
    if (op.from && (op.back || this.withdrawn.size)) this.unsaid.push(op)
    if (!op.back || !op.from) return
    this.withdrawn.undo(op, writtenAt({ l: op.l, a: op.a, from: op.back } as Op, op.rids.length), writtenAt(op, op.rids.length))
  }
  private instead(sh: string, col: string, rid: number, o: Reg): Instead | undefined { let e: Instead | undefined; for (let i = 0; i < 50; i++) { const y = this.withdrawn.get(sh, col, rid, e?.o ?? o); if (!y) break; e = y; if (!y.x) break } return e }
  private takeOut(doc: DashDoc): void {
    const cells = new Map<string, Set<number>>(), add = (sh: string, col: string, rid: number): void => { const n = rowNode(sh, rid), o = this.ageOf(n, vKey(col)); if (o && this.withdrawn.has(sh, col, rid, o)) { const at = JSON.stringify([sh, col]); (cells.get(at) ?? cells.set(at, new Set()).get(at)!).add(rid) } }
    if (this.sweep) {
      // (each cell of these columns, or each that was taken back: whichever are fewer. What a state has only told may be any rows)
      const told = new Map<string, [string, string]>(), rows = new Map<string, number[]>(); let n = 0
      for (const b of this.withdrawn.told) for (const col of b.col === '' ? tableOf(doc, b.sh)?.columns.map((c) => c.id) ?? [] : [b.col]) told.set(`${b.sh}\u001f${col}`, [b.sh, col])
      const rowsIn = (sh: string): number[] => rows.get(sh) ?? rows.set(sh, [...rleExpand(tableOf(doc, sh)?.rids ?? []), ...Object.keys(this.stash).flatMap((m) => (m[0] === 'r' && !isCmNode(m) && nodeSheet(m) === sh ? [Number(nodeTail(m))] : []))]).get(sh)!
      const at = new Map<string, [string, string]>(); for (const u of this.withdrawn) at.set(`${u.sh}\u001f${u.col}`, [u.sh, u.col])
      for (const [sh] of at.values()) n += rowsIn(sh).length
      if (this.withdrawn.cells < n) for (const u of this.withdrawn) for (const rid of u.rids) add(u.sh, u.col, rid); else for (const [k, x] of at) told.set(k, x)
      for (const [sh, col] of told.values()) for (const rid of rowsIn(sh)) add(sh, col, rid)
    }
    else for (const op of this.unsaid) for (const rid of op.rids) add(op.sh, op.col, rid)
    this.sweep = false; this.unsaid = []
    for (const [at, rids] of cells) {
      const [sh, col] = JSON.parse(at) as [string, string], t = tableOf(doc, sh), k = vKey(col), put: Array<[number, Val]> = []
      for (const rid of rids) {
        const n = rowNode(sh, rid), r = this.reg(n, k)!, e = this.instead(sh, col, rid, this.ageOf(n, k)!)!
        this.aged.set(`${n} ${k}`, { r, o: e.o })
        // (only that it was taken back is known here: what stands instead is asked for, and whoever has heard the undo gives it)
        if (!e.x) { delete this.regs[n][k]; this.aged.delete(`${n} ${k}`); /* (nor is it given to anybody who asks for what stands there) */ for (const l of [this.stash[n], this.asTyped[n]]) if (l?.[k] && cmpReg(l[k].r, r) === 0) delete l[k]; if (this.past.get(`${n} ${k}`) && cmpReg(this.past.get(`${n} ${k}`)!.r, r) === 0) this.past.delete(`${n} ${k}`); (this.gaps[n] ??= {})[k] = clone(r); this.gapsDue = true; continue }
        const x = asOf(clone(e.x), r), had = this.stash[n]?.[k]
        if (this.typedOf(n, k, r)) delete this.asTyped[n][k]
        if (had && cmpReg(had.r, r) === 0) this.parkVal(n, col, x)
        else if (t && rleHas(t.rids, rid) && room(t, col) && cmpReg(this.cellAuth(sh, rid, k, this.rowNames(n, col)) ?? r, r) === 0 && ![colNode(sh, col), shNode(sh)].some((b) => this.births[b] && !regNewer(r, this.births[b]))) put.push([rid, x])
      }
      if (put.length) this.putVals(doc, t!, col, put)
    }
  }
  /**
   * …for a state or a file. It says what stands there in the end, and never a value that was itself taken back. Where somebody has typed since, what stood there is
   * old text and nobody's business: only that it was taken back is said (`taken`), so that an undo of what was typed does not bring it in again.
   */
  private undosOut(): Pick<SyncStateJSON, 'undos' | 'taken'> {
    const by = new Map<string, { base: Pick<CellOp, 'a' | 's' | 'l' | 'sh'>; col: string; l: Array<[number, Val]>; w: Map<number, Reg>; o: Map<number, Reg> }>(), bare = new Map<string, { h: [string, string, number, string]; l: Set<number> }>()
    let left = 20_000 // (values. What is over that is said as taken back, and asked for)
    // (…and of a row or a column that is deleted only that it was: it may be brought back by somebody who has not heard of the undo)
    const rows = new Map<string, Array<[number, number]>>(), known = (t: TableSheet): Array<[number, number]> => rows.get(t.id) ?? rows.set(t.id, rleCompress([...new Set([...rleExpand(t.rids), ...Object.keys(this.tombs).flatMap((n) => (n[0] === 'r' && !isCmNode(n) && nodeSheet(n) === t.id ? [Number(nodeTail(n))] : []))])].sort((p, q) => p - q)) as Array<[number, number]>).get(t.id)!
    // (cut to where there are or were rows at all, and not at each one: a made-up state with many runs and many gaps came out four hundred times as long)
    const within_ = (l: ReadonlyArray<readonly [number, number]>, k: Array<[number, number]>): Array<[number, number]> => (k.length ? rowsInBoth(l, [[k[0][0], k[k.length - 1][0] + k[k.length - 1][1] - k[0][0]]]) : [])
    const there = (t: TableSheet, col: string): boolean => t.columns.some((c) => c.id === col), was = (t: TableSheet, col: string): boolean => col === '' || there(t, col) || !!this.tombs[colNode(t.id, col)]
    for (const u of [...this.withdrawn].reverse()) {
      const { sh, col, w: of } = u, t = tableOf(this.doc, sh), k = vKey(col), h: [string, string, number, string] = [sh, col, ...of], id = JSON.stringify(h)
      // (of a deleted dataset too, and there without the column, whose id may be made from its name)
      if (!t && this.tombs[shNode(sh)]) { const g: [string, string, number, string] = [sh, '', ...of], at = JSON.stringify(g), b = bare.get(at) ?? { h: g, l: new Set<number>() }; for (const rid of u.rids) b.l.add(rid); bare.set(at, b); continue }
      if (!t || !was(t, col)) continue
      const here = there(t, col)
      for (const rid of u.rids) {
        const n = rowNode(sh, rid), x = this.ageOf(n, k) ?? this.reg(n, k)
        if (!x || !here || !rleHas(t.rids, rid)) { if (rleHas(known(t), rid)) (bare.get(id) ?? bare.set(id, { h, l: new Set() }).get(id)!).l.add(rid); continue }
        const e = regNewer(x, of) || left <= 0 ? undefined : this.instead(sh, col, rid, of)
        if (!e?.x) { (bare.get(id) ?? bare.set(id, { h, l: new Set() }).get(id)!).l.add(rid); continue }
        left--; const y = this.withdrawn.get(sh, col, rid, of)!
        const at = JSON.stringify([y.by, sh, col]), g = by.get(at) ?? by.set(at, { base: { a: y.by[0], s: y.by[1], l: y.by[2], sh }, col, l: [], w: new Map(), o: new Map() }).get(at)!
        if (g.w.has(rid)) continue
        g.l.push([rid, e.x]); g.w.set(rid, of); g.o.set(rid, e.o)
      }
    }
    // (…and what was only told here, of the rows that there are or were)
    const more = [...this.withdrawn.told].flatMap(({ sh, col, w, runs }): Array<[string, string, number, string, Array<[number, number]>]> => { const t = tableOf(this.doc, sh); if (!t && this.tombs[shNode(sh)]) return [[sh, '', w[0], w[1], runs.map(([p, n]): [number, number] => [p, n])]]; const on = t && was(t, col) ? within_(runs, known(t)) : []; return on.length ? [[sh, col, w[0], w[1], on]] : [] })
    const l = [...by.values()].reverse().flatMap((g) => cellOps(g.base, g.col, g.l).map((o): CellOp => this.unnamed({ ...o, from: runsOf(o.rids.map((x) => g.o.get(x)!)), back: runsOf(o.rids.map((x) => g.w.get(x)!)) }) as CellOp))
    return { ...(l.length ? { undos: l } : {}), ...(bare.size + more.length ? { taken: [...more, ...[...bare.values()].reverse().map(({ h, l }): [string, string, number, string, Array<[number, number]>] => [...h, rleCompress([...l].sort((p, q) => p - q)) as Array<[number, number]>])] } : {}) }
  }
  private takenBy(l: unknown, vv: Record<string, number>): void {
    const by = new Map<string, { sh: string; c: string; w: Reg; l: Array<[number, number]> }>()
    for (const e of Array.isArray(l) ? l.slice(-UNDOS_KEPT) as unknown[] : []) {
      const [sh, c, x, a, rids] = Array.isArray(e) ? e as unknown[] : []
      if (typeof sh !== 'string' || typeof c !== 'string' || !isStamp([x, a], MAX_L) || (a as string).length > 200 || !(vv[a as string] > 0) || !Array.isArray(rids)) continue
      const l = (rids as unknown[]).slice(0, 100_000).filter((x): x is [number, number] => Array.isArray(x) && Number.isSafeInteger(x[0]) && Number.isSafeInteger(x[1]) && x[1] > 0 && x[0] >= 0 && Number.isSafeInteger(x[0] + x[1]))
      if (!l.length) continue
      const id = JSON.stringify([sh, c, x, a]), g = by.get(id)
      if (g) for (const e of l) g.l.push(e); else by.set(id, { sh, c, w: [x as number, a as string], l })
    }
    for (const g of by.values()) this.withdrawn.only(g.sh, g.c, g.w, g.l)
    if (this.withdrawn.size) this.sweep = true
  }
  /** (only of edits that whoever sends this has heard of) */
  private undosIn(l: unknown, vv: Record<string, number>): void { for (const o of Array.isArray(l) ? l.slice(-20_000) : []) if (validOp(o) && o.op === 'cell' && !hasUnsafeKeys(o) && !isUnsafeOp(o) && o.s <= (vv[o.a] ?? 0)) this.takesBack(o); this.sweep = this.withdrawn.size > 0 }
  /** …if it is newer than what an undo would put back there (or is that already: the undo before this one brought it, and the next one leaves it) */
  private without_(n: string, k: string): (Val & { o: Reg }) | undefined { if (this.again__(n, k)) return undefined; const e = this.beneath.get(`${n} ${k}`), x = this.ownAt(n, k), t = x && this.took(x, n, k); return e && e.o[1].split('!')[0] !== this.actor && t && (regNewer(e.o, t) || (cmpReg(e.o, t) === 0 && !!this.was_.get(x.join(' '))?.undo)) && !this.withdrawn.has(nodeSheet(n), keyCol(k), Number(nodeTail(n)), e.o) ? e : undefined }
  private before_(n: string, k: string): Reg | undefined { const x = this.ownAt(n, k); return this.without_(n, k)?.o ?? (x && this.took(x, n, k)) }
  /** the edit of this person's that a value is of, also when somebody else has put it back in */
  private ownAt(n: string, k: string): Reg | undefined { const x = this.reg(n, k), o = this.ageOf(n, k); return x && o && o[1] === this.actor ? o : x }
  private took(x: Reg, n: string, k: string): Reg | undefined {
    const id = x.join(' '), e = this.was_.get(id)
    if (!e) return undefined
    let at = this.tookAt.get(id)
    if (!at) { const l = placesIn(e.op), w = writtenAt({ ...e.op, l: MAX_L, from: e.from } as Op, l.length); this.tookAt.set(id, at = new Map(l.map(([m, c], i) => [`${m} ${c}`, w[i]]))) }
    return at.get(`${n} ${k}`)
  }
  /** this person's own edit took the place of values that were so old */
  private replaced(op: Op, was: Reg[], gone = false, undo = !!this.undoing): void {
    const places = placesIn(op), then = undo ? places.map(([n, k], i) => this.took(was[i], n, k) ?? was[i]) : was
    const light = (op.op === 'cell' ? { op: 'cell', sh: op.sh, col: op.col, rids: op.rids } : { op: 'ovr', sh: (op as OvrOp).sh, keys: (op as OvrOp).keys }) as unknown as Op
    this.was_.set(`${op.l} ${op.a}`, { op: light, from: runsOf(then), n: places.length, gone, undo })
    this.wasSize += places.length
    this.tookAt.clear()
    for (const [k, e] of this.was_) { if (this.was_.size <= 2000 && (this.wasSize <= 1e6 || this.was_.size < 2)) break; this.was_.delete(k); this.wasSize -= e.n }
    if (undo) this.dated(op)
  }
  /** how old what was given back is where this edit writes: an undo that somebody made of something older comes later than it, and says nothing about it */
  private stood(op: Op, g: Gave): void {
    if (op.op !== 'cell') return
    const m = g.stood ??= new Map(), takes = op.back ? writtenAt({ l: op.l, a: op.a, from: op.back } as Op, op.rids.length) : null
    // (but where it takes back that very value)
    placesIn(op).forEach(([n, k], i) => { const at = `${n} ${k}`, o = this.ageAt(n, k); if (takes && cmpReg(takes[i], m.get(at) ?? o) === 0) m.delete(at); else if (!m.has(at)) m.set(at, o) })
  }
  private arrives(op: Op): void {
    const sh = sheetOf(op)
    if (sh === undefined || op.with || (op.re && (op.op === 'ins' || op.op === 'del' || op.op === 'rins' || op.op === 'rdel'))) return
    const at = [shNode(sh), ...(op.op === 'cell' ? [colNode(sh, op.col), ...op.rids.map((x) => rowNode(sh, x))] : op.op === 'ovr' ? op.keys.flatMap((k) => [colNode(sh, k.slice(0, k.indexOf(':'))), rowNode(sh, Number(k.slice(k.indexOf(':') + 1)))]) : (op.op === 'set' || op.op === 'ins' || op.op === 'del') && op.n?.[0] === 'c' ? [op.n] : op.op === 'rins' || op.op === 'rdel' ? [] : ['']) ]
    if (op.op === 'ins' ? op.n[0] === 'c' && this.tooLate(op.n, op) : op.op === 'rins' && op.rids.some((x) => this.tooLate(rowNode(sh, x), op))) { this.late.push({ op: clone(op), g: { r: [0, ''], l: 0, hv: {} } }); return }
    if (at.includes('')) return
    for (const n of at) { const g = this.gave.get(n); if (g && cmpReg(this.births[n], g.r) === 0 && !newer(op.l, op.a, [g.l, this.actor]) && op.s > (g.hv[op.a] ?? 0)) { this.stood(op, g); this.late.push({ op: clone(op), g }); return } }
    // …or it goes with a column, or a row, that its author has put in and that is made again itself
    if (this.late.length && (op.op === 'cell' || op.op === 'ovr' || op.op === 'set')) {
      const with_ = this.late.find(({ op: x }) => x.a === op.a && (x.op === 'ins' ? at.includes(x.n) : x.op === 'rins' && x.sh === sh && x.rids.some((r) => at.includes(rowNode(sh, r)))))
      if (with_) { this.late.push({ op: clone(op), g: with_.g }); return }
    }
    // …or it is newer than a value that this person has put back or made again under a later stamp
    if (!this.aged.size) return
    const l = placesIn(op), when = writtenAt(op, l.length)
    // (a row that this person has put in again: what it holds is as old as the insert that was repeated)
    const row = (n: string, i: number): boolean => { const b = this.births[n], x = b && this.aged.get(`${n} *`); return !!b && !!x && cmpReg(x.r, b) === 0 && b[1] === this.actor && !newer(op.l, op.a, b) && regNewer(when[i], x.o) }
    // (of a correction only the half that it is about: or the other half is answered without end)
    if (l.some(([n, k], i) => { if (op.op === 'ovr' && !(op.m[i >> 1] & (i % 2 ? 2 : 1))) return false; const x = this.reg(n, k), o = this.ageOf(n, k); if ((!x || !regNewer(x, this.births[n] ?? [0, ''])) && row(n, i)) return true; return !!x && !!o && (byOf(x) === this.actor || this.selves.has(byOf(x))) && !newer(op.l, op.a, x) && regNewer(when[i], o) })) this.late.push({ op: clone(op), g: { r: [0, ''], l: 0, hv: {} } })
  }
  /** What others wrote and this copy had not heard, in a file or a state: as if each edit had arrived by itself. */
  private cameWith(rdoc: DashDoc, rstate: SyncStateJSON, knew: Record<string, number>, had: Map<string, Reg>): void {
    const old = new Map<string, Reg>()
    this.eachAge(rstate.ages, rstate.regs, (n, k, r, o) => { const x = rstate.regs?.[n]?.[k]; if (x && cmpReg(trueReg(x), r) === 0) old.set(`${n} ${k}`, o) })
    for (const t of rdoc.sheets) if (t.kind === 'table') {
      const rows = rleExpand(t.rids)
      rows.forEach((rid, i) => {
        const n = rowNode(t.id, rid)
        for (const [k, r0] of Object.entries(rstate.regs?.[n] ?? {})) {
          const r = trueReg(r0), a = r[1], s = rstate.vv?.[a] ?? 0, here = this.reg(n, k), col = keyCol(k), before = (x?: Reg): boolean => !!x && !regNewer(r, x)
          if (a === this.actor || s <= (knew[a] ?? 0) || (here && cmpReg(here, r) === 0 && !before(this.births[n]) && !before(this.births[colNode(t.id, col)]))) continue
          const o = old.get(`${n} ${k}`), h = had.get(`${n} ${k}`)
          if ((h && !regNewer(o ?? r, h)) || [n, colNode(t.id, col)].some((x) => { const b = rstate.births?.[x]; return b && regNewer(b, r) })) continue // (what was here is as new, or it is not what is there now)
          // (what an undo has put back here is older than what they bring, which whoever undid had not heard of: that is written again, `unheard`)
          const now = here && regNewer(here, r) && k === vKey(col) && t.data[col] ? this.ageOf(n, k) : undefined, is = o ?? r
          if (now && regNewer(is, now) && byOf(is) !== this.actor && !this.withdrawn.has(t.id, col, rid, is)) { const [one] = cellOps({ a: is[1], s, l: is[0], sh: t.id }, col, [[rid, asOf(this.theirs_(rstate, t, col, i, rid), is)]]); this.late.push({ op: one, g: { r: [0, ''], l: 0, hv: {}, mine: true } }) }
          const base = { a, s, l: r[0], sh: t.id, ...(o ? { from: [[2, o[0], o[1]]] as Array<[number, number, string]> } : {}) }
          if (k === vKey(col)) { if (t.data[col]) for (const o of cellOps(base, col, [[rid, this.theirs_(rstate, t, col, i, rid)]])) this.arrives(o) }
          else if (k === oKey(col) || k === oPKey(col)) this.arrives({ ...base, op: 'ovr', keys: [`${col}:${rid}`], v: [clone(t.cells?.[`${col}:${rid}`] ?? null)], m: [k === oKey(col) ? 1 : 2] })
        }
      })
    }
  }
  /** Two have deleted one record, each in another row, since one of them had not heard of a sort: a row comes back for the
   *  record that has none (order.ts `tooMany`). Whoever may write says it; two who both do say the same. */
  private rowsBack(doc: DashDoc): Op[] {
    const out: Op[] = [], res: ApplyResult = { changed: false, structure: true }
    for (const s of doc.sheets) {
      if (s.kind !== 'canvas' || !this.lines.seats(s.id).left) continue
      const ids = tooMany(this.lines.known(s.id), this.lines.of(s.id, 'row'), this.lines.of(s.id, 'col'))
      if (!ids.length) continue
      this.doc = doc
      const o = this.outward({ ...this.stamp(), op: 'lst', sh: s.id, ax: 'row', ids, dead: 0 })
      this.applyLst(doc, o as LstOp, res)
      this.writeLines(doc)
      out.push(o)
    }
    return out
  }
  /** the last moves of cells, in the order in which they were heard */
  private mvs: CvCellOp[] = []
  /** …and when this window took notice of each: its own last edit then, and the clock */
  private heardMoves = new Map<string, { seq: number; l: number }>()
  /** keeps a move; false: it is known, or none */
  private moved(op: CvCellOp): boolean {
    if (op.op !== 'cvc' || !op.mv || !op.hv || this.mvs.some((o) => o.a === op.a && o.s === op.s)) return false
    this.mvs.push({ a: op.a, s: op.s, l: op.l, op: 'cvc', sh: op.sh, keys: [], v: [], m: [], mv: op.mv, hv: op.hv })
    if (this.mvs.length > MOVES_KEPT) for (const o of this.mvs.splice(0, this.mvs.length - MOVES_KEPT)) { this.heardMoves.delete(moveId(o)); this.turned.delete(moveId(o)) }
    return true
  }
  /** …of which a file or a snapshot takes the latest, as long as they are short */
  private lastMoves(): CvCellOp[] { let n = 0, i = this.mvs.length; while (i && (n += this.mvs[i - 1].mv!.length) <= MOVES_MAX / 2) i--; return this.mvs.slice(i) }
  /** by move: formulas of this person that followed it, as they were and as they are, in identities: rows come and go */
  private turned = new Map<string, Array<{ sh: string; k: string; was: CanvasCell; to: CanvasCell }>>()
  /** the move that this one takes back */
  private undoneBy(op: CvCellOp): CvCellOp | undefined {
    const there = JSON.stringify(op.mv!.flatMap((_, i) => [op.mv![i ^ 1]]))
    return this.mvs.slice(0, this.mvs.indexOf(op)).reverse().find((o) => o.a === op.a && JSON.stringify(o.mv) === there)
  }
  /** where the cells of a move went, by what this copy calls those places now */
  private partsOf(doc: DashDoc, op: CvCellOp): Move[] {
    const names = sheetNames(doc.sheets), place = (c: CanvasCell): [string, Box] | null => {
      const f = this.cx().decCell(c, op.sh).cell.f
      let at: [string, Box] | null = null
      if (typeof f === 'string') mapRefs(f, (u) => { const to = u.to ?? u.from, on = u.sheet === undefined ? op.sh : names.id(u.sheet); if (on) at = [on, { top: Math.min(u.from.row, to.row), bottom: Math.max(u.from.row, to.row), left: Math.min(u.from.col, to.col), right: Math.max(u.from.col, to.col) }]; return u.text })
      return at
    }
    const parts: Move[] = []
    for (let i = 0; i + 1 < op.mv!.length; i += 2) {
      const a = place(op.mv![i]), b = place(op.mv![i + 1])
      // (a row put in among them at the same moment: they are no longer the same shape)
      if (!a || !b || a[1].bottom - a[1].top !== b[1].bottom - b[1].top || a[1].right - a[1].left !== b[1].right - b[1].left) continue
      const row: Run = [a[1].top, a[1].bottom, b[1].top], one = parts.find((x) => x.from === a[0] && x.to === b[0] && x.cols[0][0] === a[1].left && x.cols[0][1] === a[1].right && x.cols[0][2] === b[1].left)
      if (one) one.rows.push(row); else parts.push({ from: a[0], to: b[0], rows: [row], cols: [[a[1].left, a[1].right, b[1].left]] })
      if (parts.length > 50) return [] // (nothing that somebody cuts has so many shapes)
    }
    return parts
  }
  /** a formula of sheet `self` after such a move */
  private followOne(parts: readonly Move[], names: SheetNames, f: string, self: string): string { for (const x of parts) { const to = movedText(x, names, f, self, self, false); if (to !== f) return to } return f }
  /** What a step of undo writes was so when it was made. Cells that somebody has moved since are where they are now. */
  private movedSince(doc: DashDoc, patches: Patch[], m: Mark): Patch[] {
    let l = this.mvs.filter((o) => o.a !== this.actor && o.a !== m.actor && (this.heardMoves.get(moveId(o))?.l ?? -1) >= m.l)
    for (const o of l.slice()) { const was = this.undoneBy(o); if (was && l.includes(was)) l = l.filter((x) => x !== o && x !== was) }
    if (!l.length) return patches
    const names = sheetNames(doc.sheets), moves = l.map((o) => this.partsOf(doc, o))
    const say = <T extends CanvasCell | CellOverride | null | undefined>(c: T, sheet: string): T => (typeof c?.f === 'string' ? { ...c, f: moves.reduce((f, p) => this.followOne(p, names, f, sheet), c.f) } : c)
    return patches.map((p) => (p.op === 'setCanvasCells' ? { ...p, cells: Object.fromEntries(Object.entries(p.cells).map(([k, c]) => [k, say(c, p.sheet)])) } : p.op === 'setOverrides' ? { ...p, v: p.v.map((c) => say(c, p.sheet)) } : p))
  }
  /** a move in formulas, which say the same cells to everybody */
  private saidOf(m: Move): CanvasCell[] {
    const names = this.names(), area = (sh: string, r: number, r1: number, c: number, c1: number): CanvasCell => ({ f: `=${qualify(names.name(sh) ?? '', boxText({ top: r, bottom: r1, left: c, right: c1 }))}` })
    return m.rows.flatMap(([a, b, to]) => m.cols.flatMap(([c, d, on]) => [area(m.from, a, b, c, d), area(m.to, to, to + b - a, on, on + d - c)]))
  }
  /**
   * Somebody has moved cells, and this person had written a formula about them meanwhile, which they had not heard of: it follows them,
   * as every other one did there. Who wrote the formula says so, and nobody else, so that it is said once. `log`: the edits known here.
   */
  followed(doc: DashDoc, log: readonly Op[]): Op[] {
    const out: Op[] = []
    for (const op of this.mvs.slice()) {
      if (this.heardMoves.has(moveId(op))) continue
      this.heardMoves.set(moveId(op), { seq: this.seq, l: this.lamport })
      if (op.a === this.actor) continue
      const names = sheetNames(doc.sheets), parts = this.partsOf(doc, op)
      if (!parts.length) continue
      // (a move that is taken back: what was typed without knowing of it means what is there again)
      const was = this.undoneBy(op), knew = was ? this.heardMoves.get(moveId(was))?.seq ?? 0 : 0
      if (was) for (const p of parts) p.whole = true
      const cx = this.cx(), cells = new Map<string, Record<string, CanvasCell | null>>()
      for (const t of (was && this.turned.get(moveId(was))) ?? []) {
        const at = cx.addr(t.sh, t.k), now = at === null ? undefined : canvasOf(doc, t.sh)?.cells[at]
        if (now?.f !== undefined && now.f === cx.decCell(t.to, t.sh, t.k).cell.f) (cells.get(t.sh) ?? cells.set(t.sh, {}).get(t.sh)!)[at!] = { ...now, f: cx.decCell(t.was, t.sh, t.k).cell.f }
      }
      const turned: Array<{ sh: string; k: string; was: CanvasCell; to: CanvasCell }> = []
      for (const o of [...log, ...out]) {
        if (o.a !== this.actor || o.op !== 'cvc' || o.s <= (op.hv![this.actor] ?? 0) || (was && !o.at && o.s <= knew)) continue
        const s = canvasOf(doc, o.sh)
        if (s) o.keys.forEach((k, i) => {
          const v = o.v[i], at = v && o.m[i] & 1 && typeof v.f === 'string' ? cx.addr(o.sh, k) : null, now = at === null ? undefined : s.cells[at]
          if (typeof now?.f !== 'string' || cx.decCell(v!, o.sh, k).cell.f !== now.f) return
          const f = this.followOne(parts, names, now.f, o.sh)
          if (f === now.f || cells.get(o.sh)?.[at!]) return
          ;(cells.get(o.sh) ?? cells.set(o.sh, {}).get(o.sh)!)[at!] = { ...now, f }
          turned.push({ sh: o.sh, k, was: cx.encCell({ f: now.f }, o.sh), to: cx.encCell({ f }, o.sh) })
        })
      }
      if (turned.length) this.turned.set(moveId(op), turned)
      for (const [sheet, c] of cells) {
        const p: Patch[] = [{ op: 'setCanvasCells', sheet, cells: c, along: true }] // (what its author, or anybody, has typed there since is newer)
        out.push(...this.local(doc, p))
        for (const x of p) applyPatch(doc, x)
      }
    }
    return out
  }
  returned(doc: DashDoc): Op[] {
    // (a new name after the inserts, which say the old one)
    if (this.look) this.mineAgain(doc)
    const all = this.late.splice(0), late = [...all.filter(({ op }) => op.op !== 'set'), ...all.filter(({ op }) => op.op === 'set')], rows = this.rowsBack(doc)
    if (this.owed.size || this.gaveBack.size) rows.push(...this.layBack(doc))
    if (this.revived.size) rows.push(...this.revive(doc))
    if (!late.length) return rows
    return [...rows, ...this.whole(doc, () => {
      const out: Op[] = [], res: ApplyResult = { changed: false, structure: true }
      // The delete of a column that this person has put back is not made again: whoever made it may have taken it back since,
      // and two people who each repeat the other's end without it. It is there, and can be deleted. (One of a column of a
      // dataset that is back as a whole is, unless its author has put the column in again.) An insert that is made again empties the column, so what is in it now, from whoever, goes along (`full`).
      const ins = late.flatMap(({ op }) => (op.op === 'ins' && op.n[0] === 'c' ? [op] : [])), full = new Map<string, CellOp[]>(), over = new Map<string, OvrOp>(), says = new Map<string, Array<[string, unknown, Reg, Reg]>>()
      for (const { n } of ins) {
        const sh = nodeSheet(n), col = nodeTail(n), t = tableOf(doc, sh), d = t?.data[col], base = { a: this.actor, s: 0, l: 0, sh }
        const c = t?.columns.find((x) => x.id === col) as unknown as Record<string, unknown> | undefined, b = this.births[n]
        if (c) says.set(n, Object.entries(this.regs[n] ?? {}).flatMap(([k, x]): Array<[string, unknown, Reg, Reg]> => (k === 'formula' || (b && !regNewer(x, b)) ? [] : [[k, c[k], x, this.ageAt(n, k)]])))
        if (!t || !d) continue
        const l = rleExpand(t.rids).flatMap((rid, i) => { const x = this.standing(t, col, i, rid); return x.v === null || x.v === undefined ? [] : [[rid, x] as const] }), keys = Object.keys(t.cells ?? {}).filter((k) => k.startsWith(`${col}:`))
        if (l.length) full.set(n, cellOps(base, col, l, (x) => this.ageAt(rowNode(sh, x), vKey(col))))
        if (keys.length) over.set(n, { ...base, op: 'ovr', keys, v: keys.map((k) => { const x = rowNode(sh, Number(k.slice(col.length + 1))); return ovMerge(this.kept(x, oKey(col), t.cells![k]) as CellOverride, this.kept(x, oPKey(col), t.cells![k]) as CellOverride, 2) }), m: keys.map(() => 3), from: runsOf(keys.flatMap((k) => { const x = rowNode(sh, Number(k.slice(col.length + 1))); return [this.ageAt(x, oKey(col)), this.ageAt(x, oPKey(col))] })) })
      }
      // (as it was first written, with what that said of its type and its records: never what the column makes of it here by now, `1200.5` for a typed `1,200.5`)
      const make = (from: Op): Op => { const o = this.unnamed(from), { a: _a, s: _s, l: _l, ...body } = o, mine = { ...body, ...('hv' in o && o.hv && o.op !== 'del' && o.op !== 'rdel' ? this.heardOf() : {}), re: 1, ...this.stamp() } as Op; this.applyEffect(doc, clone(mine), res); out.push(mine); return mine }
      for (const { op, g } of late) {
        // (its author has put it in again since, and that has arrived)
        const again = (n: string): boolean => { const b = this.births[n]; return !!b && b[1] === op.a && regNewer(b, [op.l, op.a]) }
        if (op.op === 'del' && (this.gave.get(op.n) === g || again(op.n) || ins.some((o) => o.n === op.n && o.a === op.a && o.s > op.s))) continue
        // (nor is a type of a column that its author has given another since: said again it would be the newer of the two)
        if (op.op === 'ins' && op.n[0] === 'c' && again(op.n)) continue
        const sh = 'sh' in op ? op.sh : nodeSheet((op as { n: string }).n), t = tableOf(doc, sh), places = placesIn(op), when = new Map(writtenAt(op, places.length).map((x, i): [string, Reg] => [places[i].join(' '), x]))
        const free = (n: string, k: string): boolean => {
          const x = this.reg(n, k), w = when.get(`${n} ${k}`), stood = g.stood?.get(`${n} ${k}`)
          if (stood && w && regNewer(stood, w) && [n, shNode(nodeSheet(n))].some((y) => this.births[y] && (!x || regNewer(this.births[y], x)))) return false
          if (!x || cmpReg(x, [op.l, op.a]) === 0) return true
          if (w && n[0] === 'r' && isVKey(k) && this.withdrawn.has(nodeSheet(n), keyCol(k), Number(nodeTail(n)), w)) return false
          // (nor where somebody else has said something newer in the meantime: whose value this is has taken it back, say)
          if (g.mine && w && n[0] === 'r' && isVKey(k) && byOf(x) !== this.actor && regNewer(this.ageAt(n, k), w)) return false
          if (g.mine) return true
          // (what was written there after the value that is given back, an emptied cell too, stands)
          const of = g.of?.get(`${n} ${k}`); if (of && regNewer(this.ageOf(n, k) ?? x, of)) return false
          // (never over what is newer than it; one without a time, `again_`: over what is older than what was put back)
          return op.l ? !regNewer(this.ageOf(n, k) ?? x, when.get(`${n} ${k}`) ?? [op.l, op.a]) : !regNewer(x, [g.l, this.actor])
        }
        if (!t) continue
        let o: Op | null = op
        if (op.op === 'rdel') { // (whoever deleted rows and put them in again has not deleted them)
          const l = op.rids.filter((x) => !late.some(({ op: q }) => q.op === 'rins' && q.a === op.a && q.s > op.s && q.sh === op.sh && q.rids.includes(x)))
          o = l.length ? { ...op, rids: l } : null
        } else if (op.op === 'cell') { const on = op.rids.flatMap((x, i) => (rleHas(t.rids, x) && free(rowNode(sh, x), vKey(op.col)) ? [i] : [])); o = on.length ? { ...some(op, on), on: undefined, back: undefined } : null }
        else if (op.op === 'ovr') {
          const m = op.keys.map((k, i) => { const c = k.slice(0, k.indexOf(':')), n = rowNode(sh, Number(k.slice(c.length + 1))); return (op.m[i] & 1 && free(n, oKey(c)) ? 1 : 0) | (op.m[i] & 2 && free(n, oPKey(c)) ? 2 : 0) }), on = m.flatMap((x, i) => (x ? [i] : []))
          o = on.length ? { ...op, keys: on.map((i) => op.keys[i]), v: on.map((i) => op.v[i]), m: on.map((i) => m[i]) } : null
        } else if (op.op === 'set') o = free(op.n!, op.k) ? op : null
        else if (op.op === 'rins') {
          const on = op.rids.flatMap((x, i) => { const d = this.tombs[rowNode(sh, x)]; const past = this.aged.get(`${rowNode(sh, x)} \u2020`), own = d && past && cmpReg(past.r, d) === 0 && regNewer([op.l, op.a], past.o); return rleHas(t.rids, x) || (d && !own && regNewer(d, [op.l, op.a])) ? [] : [i] }), was = this.placesOf(t), flat = rleExpand(t.rids)
          const ord = on.map((i) => { const j = flat.findIndex((x) => (was.get(x) ?? '') > op.ord[i]), at = j < 0 ? flat.length : j, key = keyBetween(at ? this.rowKey(sh, flat[at - 1]) : '', at < flat.length ? this.rowKey(sh, flat[at]) : '') + this.keySuffix; flat.splice(at, 0, op.rids[i]); was.set(op.rids[i], op.ord[i]); this.rpos[rowNode(sh, op.rids[i])] = key; return key })
          for (const i of on) delete this.rpos[rowNode(sh, op.rids[i])]
          o = on.length ? { ...op, rids: on.map((i) => op.rids[i]), ord, ...(op.vals ? { vals: Object.fromEntries(Object.entries(op.vals).map(([c, v]) => [c, on.map((i) => v[i])])) } : {}) } : null
        }
        if (!o) continue
        if (o.op === 'del' || o.op === 'rdel') this.keepAway(doc, o)
        const said = placesIn(o)
        const mine = make({ ...o, from: said.length ? runsOf(said.map(([n, k]) => (op.l ? when.get(`${n} ${k}`) : undefined) ?? this.ageAt(n, k))) : [[1, op.l, op.a]] } as Op)
        if (mine.op === 'ins' && mine.n[0] === 'c') {
          const c = tableOf(doc, sh)?.columns.find((x) => colNode(sh, x.id) === mine.n), values = full.get(mine.n), looks = over.get(mine.n)
          if (!values && !looks) this.bring(doc, sh, [mine.n], make)
          if (c) for (const x of values ?? []) make(x)
          if (c && looks) make(looks)
          // (and what somebody has written about the column since that insert)
          for (const [k, v, x, at] of says.get(mine.n) ?? []) if (c && regNewer(x, [op.l, op.a])) make({ op: 'set', a: this.actor, s: 0, l: 0, n: mine.n, k, ...(v === undefined ? {} : { v: clone(v) }), from: [[1, at[0], at[1]]] })
          // (what its author wrote in it next is still on its way, and is about this one)
          this.gave.set(mine.n, { r: [mine.l, mine.a], l: mine.l, hv: g.hv })
        } else if (mine.op === 'rins') this.bring(doc, sh, mine.rids.map((x) => rowNode(sh, x)), make)
        for (const [n, x] of this.gave) if (x === g) this.grew.set(n[0] === 's' ? nodeSheet(n) : n, g.l)
      }
      this.finish(doc)
      return out
    })]
  }
  /** what a delete that was made again here had taken away, once what it deleted is in again */
  private bring(doc: DashDoc, sh: string, nodes: string[], make: (o: Op) => Op): void {
    for (const n of nodes) {
      const l = this.away.get(n)
      this.away.delete(n)
      for (const o of l ?? []) {
        const t = tableOf(doc, sh)
        if (o.op === 'cell') {
          const c = t?.columns.find((x) => x.id === o.col), at = t ? new Map(rleExpand(t.rids).map((x, i) => [x, i])) : new Map<number, number>(), when = writtenAt({ ...o, l: MAX_L }, o.rids.length)
          const on = o.rids.flatMap((x, i) => (at.has(x) && (when[i][0] > 0 || !same(readCell(t!.data[o.col], at.get(x)!) ?? null, this.readsAs(this.inOp(o, o.col, i), c) ?? null)) ? [i] : []))
          if (c && t!.data[o.col] && on.length) make({ ...o, rids: on.map((i) => o.rids[i]), v: on.map((i) => o.v[i]), from: runsOf(on.map((i) => when[i])) })
        } else if (o.op === 'ovr' && t) {
          const on = o.keys.flatMap((k, i) => { const c = k.slice(0, k.indexOf(':')); return t.columns.some((x) => x.id === c) && rleHas(t.rids, Number(k.slice(c.length + 1))) ? [i] : [] }), when = writtenAt({ ...o, l: MAX_L }, o.keys.length * 2)
          if (on.length) make({ ...o, keys: on.map((i) => o.keys[i]), v: on.map((i) => o.v[i]), m: on.map(() => 3), from: runsOf(on.flatMap((i) => [when[2 * i], when[2 * i + 1]])) })
        }
      }
    }
  }
  /** datasets that came back with something of somebody else's in them, and when: to make a spreadsheet of one again,
   *  with the cells of before, would leave that out */
  private grew = new Map<string, number>()
  private typedOn(s: TableSheet, late: readonly Op[], gone: readonly string[] = [], beside: readonly Column[] = []): { sheet: TableSheet; names: Map<string, string> } {
    const to = clone(s), doc = { sheets: [to] } as unknown as DashDoc, names = new Map<string, string>()
    const rowAt = this.placesOf(s), colAt = (c: string): string => this.pos[colNode(s.id, c)]?.o ?? ''
    const shown = this.names(), cx = (): Codec => new Codec(this.lines, asTable(shown, s, [...beside, ...to.columns]))
    const column = (c: Column): Column => (typeof c.formula === 'string' ? { ...c, formula: cx().decProp(s.id, formulaKey(c.id), c.formula).v as string } : c)
    for (const o of late) {
      // (this window's own is in the step; but not what somebody else had typed, and this window has only passed on)
      if (o.a === this.actor && !(o.op === 'cell' && o.re && o.from?.length && o.from.every(([, , a]) => a !== '' && a.split('!')[0] !== this.actor))) continue
      if (o.op === 'cell') { const on = to.data[o.col] ? o.rids.flatMap((r, i) => (rleHas(to.rids, r) ? [i] : [])) : []; if (on.length) applyPatch(doc, { op: 'setCells', sheet: s.id, col: o.col, rids: on.map((i) => o.rids[i]), v: on.map((i) => clone(this.readsAs(this.inOp(o, o.col, i), to.columns.find((c) => c.id === o.col)) ?? null)) }) }
      else if (o.op === 'ovr') o.keys.forEach((k, i) => {
        const col = k.slice(0, k.indexOf(':'))
        if (!to.columns.some((c) => c.id === col) || !rleHas(to.rids, Number(k.slice(col.length + 1)))) return
        const c = ovMerge(to.cells?.[k], o.v[i] ? cx().decCell(o.v[i]!, s.id).cell : null, o.m[i])
        applyPatch(doc, { op: 'setOverrides', sheet: s.id, keys: [k], v: [c], dropEmpty: true })
        this.typedBack.set(`${s.id} ${k}`, [c, (this.typedBack.get(`${s.id} ${k}`)?.[1] ?? 0) | o.m[i]])
      })
      else if (o.op === 'rins') {
        const come = o.rids.flatMap((rid, i) => (rleHas(to.rids, rid) || this.dead(rowNode(s.id, rid)) ? [] : [i])).sort((x, y) => (o.ord[x] < o.ord[y] ? -1 : o.ord[x] > o.ord[y] ? 1 : x - y)), l = rleExpand(to.rids), at: number[] = []
        let n = 0
        for (const [k, i] of come.entries()) { while (n < l.length && (rowAt.get(l[n]) ?? '') <= o.ord[i]) n++; at.push(n + k) }
        for (const i of come) rowAt.set(o.rids[i], o.ord[i])
        if (come.length) applyPatch(doc, { op: 'insertRows', sheet: s.id, rids: come.map((i) => o.rids[i]), at, values: Object.fromEntries(Object.entries(o.vals ?? {}).filter(([c]) => to.data[c]).map(([c]) => [c, come.map((i) => clone(this.readsAs(this.inOp(o, c, i), to.columns.find((x) => x.id === c)) ?? null))])) })
      }
      else if (o.op === 'rdel') { const rids = o.rids.filter((r) => rleHas(to.rids, r)); if (rids.length) { dropRowOverrides(doc, to, rids); applyPatch(doc, { op: 'deleteRows', sheet: s.id, rids }) } }
      else if (o.op === 'ins' && o.n[0] === 'c') {
        const c = o.node as Column, have = to.columns.find((x) => x.id === c.id), empty = { enc: 'raw' as const, v: Array<null>(rleCount(to.rids)).fill(null) }
        if (this.dead(o.n)) continue
        if (have) { // (another type: its values follow)
          for (const k of Object.keys(have)) if (k !== 'id' && k !== 'name' && !(k in c)) delete (have as unknown as Record<string, unknown>)[k]
          const { name, ...rest } = column(clone(c))
          Object.assign(have, rest)
          if (name !== have.name) names.set(c.id, name)
          if (to.data[c.id]) to.data[c.id] = empty
          continue
        }
        const at = to.columns.findIndex((x) => colAt(x.id) > o.ord)
        if (!this.pos[o.n] || newer(o.l, o.a, this.pos[o.n].r)) this.pos[o.n] = { p: shNode(s.id), o: o.ord, r: [o.l, o.a] }
        applyPatch(doc, { op: 'addColumn', sheet: s.id, column: column(clone(c)), at: at < 0 ? to.columns.length : at, ...(c.formula ? {} : { data: empty }) })
      } else if (o.op === 'set' && o.n?.[0] === 'c') {
        const c = to.columns.find((x) => x.id === nodeTail(o.n!))
        if (!c) continue
        if (o.k === 'name') { if (typeof o.v === 'string') names.set(c.id, o.v); continue }
        const v = o.k === 'formula' ? column({ ...c, formula: o.v as string | undefined }).formula : clone(o.v)
        if (v === undefined || v === null) delete (c as unknown as Record<string, unknown>)[o.k]; else (c as unknown as Record<string, unknown>)[o.k] = v
      }
    }
    for (const col of gone) applyPatch(doc, { op: 'removeColumn', sheet: s.id, col })
    // (in the order they have by now: somebody may have moved them while this was gone)
    if (late.some((o) => o.a !== this.actor && (o.op === 'ins' || o.op === 'ord')) && to.columns.every((c) => colAt(c.id))) to.columns.sort((x, y) => { const a = `${colAt(x.id)} ${x.id}`, b = `${colAt(y.id)} ${y.id}`; return a < b ? -1 : a > b ? 1 : 0 })
    return { sheet: to, names }
  }
  private keptNow: Kept[] = []
  /** how many cells of this step have no place any more? */
  private halved = 0
  /** are the sheets of a step there, and the ones it was about? */
  private possible(doc: DashDoc, patches: Patch[], m: Mark): boolean {
    const here = new Set(doc.sheets.map((s) => s.id)), puts = new Set(patches.flatMap((p) => (p.op === 'setSheet' && p.sheet ? [p.id] : []))), same = (id: string): boolean => this.root(id) === (m.roots[id] ?? '')
    return patches.every((p) => {
      if (p.op === 'setSheet') {
        if (p.back) return true // (shown again as it is by now)
        if (here.has(p.id)) { const g = this.grew.get(p.id); return same(p.id) && !this.othersIn(p.id, m) && (!p.sheet || (m.of === this && !(p.sheet.kind === 'canvas' && g !== undefined && g >= m.from - 1 && g <= m.l))) }
        return !p.sheet || !m.names?.some(([id, , gone]) => id === p.id && !gone)
      }
      const id = (p as { sheet?: unknown }).sheet
      if (typeof id !== 'string' || puts.has(id)) return true
      return !here.has(id) || same(id) // (one that is gone: `committable`)
    })
  }
  /** Who wrote here since a step? `clash`: somebody else, over what the step (or one after it) wrote.
   *  `keep`: somebody else, and it is no business of the step. */
  private whose(m: Mark, node: string, key: string): 'clash' | 'keep' | null {
    const at = `${node} ${key}`, r = this.reg(node, key), later = !!r && byOf(r) !== this.actor && byOf(r) !== m.actor && regNewer(trueReg(r), [m.l, m.actor]) && this.echo.get(at)?.[0] !== r[0]
    // (somebody has put this person's own value back in, as it was the newer: it is still theirs to take back)
    const o = this.ageOf(node, key), mine = (x: Reg): boolean => whenOf(x) >= m.from && whenOf(x) <= m.l && [this.actor, m.actor].includes(byOf(x)); if (r && o && mine(o) && isVKey(key)) return null
    // (somebody else has put it back, with its row or by an undo of their own: it is no edit of theirs, if it was there before this step. The count alone does not say so: a colleague's may be lower and have come later)
    if (r && o && isVKey(key) && ![this.actor, m.actor].includes(byOf(r)) && whenOf(o) <= ([this.actor, m.actor].includes(byOf(o)) ? m.l : o[0] > 0 ? m.upTo?.[byOf(o)] ?? -1 : m.l)) return null
    // (this window has written a colleague's value again, which an undo of its own had covered unheard: it is still theirs)
    if (r && o && byOf(r) === this.actor && whenOf(r) > m.l && o[0] > 0 && ![this.actor, m.actor].includes(byOf(o)) && !this.selves.has(byOf(o))) return 'clash'
    if ((this.over.get(at) ?? -1) >= m.from || (this.outdone.get(at) ?? -1) >= m.from) return 'clash'
    return later ? (m.of === this && m.l ? 'keep' : 'clash') : (this.under.get(at) ?? -1) > m.l ? 'keep' : null
  }
  /** The patches less what somebody else has written since that the step never touched; null when it did. */
  private unclaimed(doc: DashDoc, patches: Patch[], m: Mark, each: boolean): Patch[] | null {
    if (!Object.keys(this.vv).some((a) => a !== this.actor)) return patches
    const now = this.cx(), out: Patch[] = [], news = new Set<string>()
    // (after a patch that puts lines in or takes them out, the next one says places as they are then)
    let cx = now, W = this.lines, late = 0
    let clash = false, kept = this.halved
    const ask = (node: string, key: string): boolean => { const s = this.whose(m, node, key); if (s === 'clash') clash = true; return s !== null }
    /** has anybody else written in a node, of these keys? */
    const filled = (node: string, of?: (k: string) => boolean): boolean => Object.keys(this.regs[node] ?? {}).some((k) => (!of || of(k)) && this.whose(m, node, k) !== null)
    /** did it come back with something of somebody else's by this very step? */
    const theirs = (n: string): boolean => { const g = this.grew.get(n); return g !== undefined && g >= m.from - 1 && g <= m.l }
    /** a type that is taken back keeps what others have written since (`asTypedNow`) */
    const typeAlone = (p: Extract<Patch, { op: 'setColumn' }>): boolean => { const c = tableOf(doc, p.sheet)?.columns.find((x) => x.id === p.col), d = tableOf(doc, p.sheet)?.data[p.col]; return Object.keys(p.patch).every((k) => k === 'type' || k === 'seen') && 'type' in p.patch && !!c && !c.formula && !!d && d.enc !== 'pack' && patches.filter((q) => (q.op === 'setColumn' || q.op === 'setCells') && q.sheet === p.sheet && q.col === p.col).length === 1 }
    /** a lookup that is taken back: what others have written, or put back, beneath it stays (`asTypedNow`), and nobody has seen it there */
    const shows = (sh: string, col: string): boolean => keepsNone(tableOf(doc, sh)?.columns.find((x) => x.id === col)) && patches.some((q) => q.op === 'setColumn' && q.sheet === sh && q.col === col && 'kind' in q.patch)
    const inColumn = (sh: string, col: string): boolean => { const rows = rowNode(sh, 0).slice(0, -1); return Object.keys(this.regs).some((n) => n.startsWith(rows) && filled(n, (k) => k === vKey(col) || k === oKey(col) || k === oPKey(col))) }
    const halves = <T extends object>(cur: T | undefined, next: T | null, mask: number, node: string, keys: [string, string], merge: (a: T | undefined, b: T | null, m: number) => T | null): T | null | undefined => {
      const left = (mask & 1 && !ask(node, keys[0]) ? 1 : 0) | (mask & 2 && !ask(node, keys[1]) ? 2 : 0)
      if (each && clash) { clash = false; kept++; return undefined }
      return left === mask ? next : left ? merge(cur, next, left) : undefined
    }
    for (const p of patches) {
      if (clash) return null
      if (p.op === 'setSheet') news.add(p.id)
      const id = (p as { sheet?: unknown }).sheet
      if (typeof id === 'string' && news.has(id)) { out.push(p); continue } // (put in by this very step)
      switch (p.op) {
        case 'setCanvasCells': {
          const n = shNode(p.sheet), cur = canvasOf(doc, p.sheet)?.cells ?? {}, cells: typeof p.cells = {}
          for (const [k, c] of Object.entries(p.cells)) {
            const key = cx.key(p.sheet, k), at = cx === now ? k : now.addr(p.sheet, key)
            if (at === null) { if (ask(n, cvKey(key)) || ask(n, cvPKey(key))) clash = true; cells[k] = c; continue } // (in a line that this step brings back)
            // What went after another cell that somebody else has moved since is no edit of theirs, and what this step says is made to
            // follow as well (`movedSince`). But a cell that was pasted here and that they have moved on is not here to be taken back.
            const r = this.reg(n, cvKey(key)), said = `${n} ${cvKey(key)}`, went = !!r && r[1].includes('!') && byOf(r) !== this.actor && typeof cur[at]?.f === 'string' && (['', this.actor].includes(r[1].split('!')[0]) || r[0] < m.from) && (this.outdone.get(said) ?? -1) < m.from
            if (went && (p.along || p.moved)) { cells[k] = c; continue }
            if (p.moved && this.whose(m, n, cvKey(key)) === 'clash') clash = true
            const v = halves(cur[at], c ?? null, cvMask(cur[at], c ?? null), n, [cvKey(key), cvPKey(key)], cvMerge)
            if (v !== undefined) cells[k] = v
          }
          if (Object.keys(cells).length) out.push({ ...p, cells })
          break
        }
        case 'setOverrides': {
          const cur = tableOf(doc, p.sheet)?.cells ?? {}, keys: string[] = [], v: typeof p.v = []
          const t = tableOf(doc, p.sheet)
          p.keys.forEach((k, i) => {
            if (each && !(t && rleHas(t.rids, Number(k.slice(k.indexOf(':') + 1))) && t.columns.some((c) => c.id === k.slice(0, k.indexOf(':'))))) { kept++; return }
            const col = k.slice(0, k.indexOf(':')), mask = ovMask(cur[k], p.v[i] ?? null) & ~(this.typedBack.get(`${p.sheet} ${k}`)?.[1] ?? 0), x = halves(cur[k], p.v[i] ?? null, mask, rowNode(p.sheet, Number(k.slice(col.length + 1))), [oKey(col), oPKey(col)], ovMerge)
            if (x !== undefined) { keys.push(k); v.push(x) }
          })
          if (keys.length) out.push({ ...p, keys, v })
          break
        }
        case 'setCells': {
          const t = tableOf(doc, p.sheet), under = shows(p.sheet, p.col), on = p.rids.map((r) => {
            if (under) return this.whose(m, rowNode(p.sheet, r), vKey(p.col)) === null
            const free = !(each && !(t?.data[p.col] && rleHas(t.rids, r))) && !ask(rowNode(p.sheet, r), vKey(p.col))
            if (each && !free) { clash = false; kept++ }
            return free
          })
          if (on.some((x) => x)) out.push(on.every((x) => x) ? p : { ...p, rids: p.rids.filter((_, i) => on[i]), v: p.v.filter((_, i) => on[i]) })
          break
        }
        case 'setCanvasSizes': {
          if (p.fits) { const cols = Object.fromEntries(Object.entries(p.cols ?? {}).filter(([k]) => this.whose(m, shNode(p.sheet), cvZKey('w', cx.sizeKey(p.sheet, `w${k}`).slice(1))) === null)); if (Object.keys(cols).length) out.push({ ...p, cols }); break }
          for (const [w, bag] of [['w', p.cols], ['h', p.rows]] as const) for (const k of Object.keys(bag ?? {})) if (ask(shNode(p.sheet), cvZKey(w, cx.sizeKey(p.sheet, w + k).slice(1)))) clash = true
          out.push(p)
          break
        }
        case 'setDocProps': {
          let names = p.props.names as Record<string, unknown> | undefined
          const all = 'names' in p.props || !!p.drop?.includes('names'), cur = (doc.names ?? {}) as Record<string, unknown>
          if (all) for (const k of new Set([...Object.keys(cur), ...Object.keys(names ?? {})])) {
            const mine = Object.hasOwn(names ?? {}, k) ? names![k] : undefined, now = Object.hasOwn(cur, k) ? cur[k] : undefined
            // (the step wrote the whole table: what somebody else made of a name it did not touch stays, also at the same moment)
            const r = this.reg(DOC_NODE, `names.${k}`)
            if (JSON.stringify(mine) === JSON.stringify(now) || (!ask(DOC_NODE, `names.${k}`) && (!r || r[1] === this.actor || r[1] === m.actor))) continue
            names = { ...names }
            if (now === undefined) delete names[k]; else names[k] = now
          }
          for (const k of [...Object.keys(p.props), ...p.drop ?? []]) if (k !== 'names' && ask(DOC_NODE, k)) clash = true
          const some = names && Object.keys(names).length
          out.push(!all ? p : { ...p, props: some ? { ...p.props, names } : p.props, ...(p.drop ? { drop: some ? p.drop.filter((k) => k !== 'names') : p.drop } : {}) })
          break
        }
        case 'setSheetProps': for (const k of [...Object.keys(p.props), ...p.drop ?? []]) if (k !== 'comments' && ask(shNode(p.sheet), k)) clash = true; out.push(p); break
        case 'setColumn': if (p.fits && this.whose(m, colNode(p.sheet, p.col), 'w') !== null) break
          if (Object.keys(p.patch).some((k) => ask(colNode(p.sheet, p.col), k)) || (p.data && !typeAlone(p) && !shows(p.sheet, p.col) && inColumn(p.sheet, p.col))) clash = true; out.push(p); break
        case 'deleteRows': if (p.rids.some((r) => filled(rowNode(p.sheet, r)) || theirs(rowNode(p.sheet, r)))) clash = true; out.push(p); break
        case 'removeColumn': if (inColumn(p.sheet, p.col) || theirs(colNode(p.sheet, p.col))) clash = true; out.push(p); break
        case 'setMeasure': ask(DOC_NODE, `measures.${p.name}`); out.push(p); break
        case 'setView': ask(DOC_NODE, 'views'); out.push(p); break
        case 'setTitle': if (ask(DOC_NODE, 'title')) clash = true; out.push(p); break
        case 'setComment': if (!p.comment && filled(cmNode(p.sheet, p.id))) clash = true; out.push(p); break
        case 'shiftCanvas': {
          out.push(p)
          W = setLines(W, p, p.ids ?? (p.count < 0 ? W.of(p.sheet, p.axis).runs(p.at, -p.count) : []), p.count < 0, () => later(late++))
          cx = this.cx(W)
          break
        }
        // (somebody has sorted since: theirs is the order now)
        case 'sortCells': { const o = this.lines.known(p.sheet).order; if (o && o.at[1] !== this.actor && o.at[1] !== m.actor && newer(o.at[0], o.at[1], [m.l, m.actor])) clash = true; out.push(p); break }
        default: out.push(p)
      }
    }
    if (kept && out.length) this.keptNow.push({ axis: 'cell', count: kept })
    return clash ? null : out
  }
  private remapped(doc: DashDoc, patches: Patch[], m: Mark): Patch[] {
    this.prior = m.of === this && m.prior ? new Map(m.prior) : null
    this.sure = this.prior ? new Set(m.sure) : new Set()
    this.gives = new Map(patches.flatMap((p) => (p.op === 'setSheet' && p.sheet ? [[p.id, m.before[p.id] ?? ''] as const] : [])))
    // Undoing a sheet's delete shows it again; it is not put in a second time, and if somebody
    // else has shown it already there is nothing left to do.
    const seen = m.names?.filter(([, , gone]) => !gone), tabs = !seen || seen.length === doc.sheets.length && seen.every(([id]) => doc.sheets.some((s) => s.id === id))
    patches = patches.filter((p) => {
      if (p.op !== 'setSheet' || !p.sheet || !doc.sheets.some((s) => s.id === p.id)) return true
      return !p.back
    }).map((p) => {
      if (p.op !== 'setSheet' || !p.sheet) return p
      const then = m?.of === this ? this.versions.findIndex((v, i) => v.id === p.id && i >= m.sheets) : -1
      // (deleted before the workbook was shared: the others never had it)
      if (p.back && this.attic[p.id] && this.own.has(p.id)) {
        const n = shNode(p.id), away = Object.fromEntries(Object.entries(this.stash[n] ?? {}).filter(([k]) => isCvKey(k) && this.parked(n, k)).map(([k, e]) => [k, e.v]))
        return { ...p, sheet: this.attic[p.id], ...(Object.keys(away).length ? { away } : {}) } as Patch
      }
      // (another version was put in under its name and deleted again: that is not what this step deleted)
      if (p.back && this.attic[p.id] && (then < 0 || this.whole(doc, () => this.othersIn(p.id)))) return { ...p, und: true, ...(tabs ? {} : { at: undefined }) } as Patch
      const old = m?.of !== this ? undefined : p.back ? this.versions[then] : this.versions.slice(0, m.sheets).reverse().find((v) => v.id === p.id)
      if (!old) return p
      const n = shNode(p.id), cut = Object.fromEntries([...this.prior ?? []].flatMap(([k, v]) => (v !== undefined && k.startsWith(`${n} `) ? [[k.slice(n.length + 1), v]] : [])))
      return Object.keys(old.parked).length || Object.keys(cut).length ? { ...p, away: old.parked, mine: old.mine, cut } as Patch : p
    })
    patches = this.renameStep(doc, patches, m)
    const still = m.of === this && this.others <= m.n
    // (a line that somebody else has written in since stays, whether this takes back an insert or deletes it again: it is asked whenever there is somebody else)
    if (still && (!Object.keys(this.vv).some((x) => x !== this.actor) || !patches.some((p) => p.op === 'shiftCanvas' && p.count < 0))) return patches
    // (what the step says names the sheets as they are called after it)
    this.renamed = this.naming(patches, this.attic)
    let V = m.of.linesAt(m.n), W = this.lines, late = 0 // not stamps: these are only asked where things are
    const out: Patch[] = []
    const set = (l: Lines, p: CanvasShift, ids: readonly LineRun[], dead: boolean): Lines => setLines(l, p, ids, dead, () => later(late++))
    for (const one_ of patches) {
      let p = one_
      if (p.op !== 'shiftCanvas') {
        const q = still ? p : this.reframe(p, this.cx(V), this.cx(W))
        if (q) out.push(q)
        continue
      }
      const ids = p.ids ?? (p.count < 0 ? V.of(p.sheet, p.axis).runs(p.at, -p.count) : [])
      if (!ids.length) { out.push(p); continue }
      const dead = p.count < 0, full = dead ? this.filled(doc, p.sheet, p.axis, m) : null
      const x = W.of(p.sheet, p.axis)
      let kept = 0
      // each line that this changes, by where it is (deleted) or will be (back)
      const one: Array<[number, LineId]> = []
      const lines = ids.flatMap(([id, n]) => { const [src, k] = splitId(id); return Array.from({ length: n }, (_, i) => lineId(src, k + i)) })
      const after = dead ? W : set(W, p, ids, false)
      for (const id of lines) {
        const at = x.pos(id)
        if (dead ? at < 0 : at >= 0) continue
        if (dead && full?.has(id)) { kept++; continue }
        const to = dead ? at : after.of(p.sheet, p.axis).pos(id)
        if (to >= 0) one.push([to, id])
      }
      one.sort((a, b) => a[0] - b[0])
      const groups: Array<{ at: number; ids: LineRun[]; n: number }> = []
      for (const [at, id] of one) {
        const g = groups[groups.length - 1]
        if (!g || g.at + g.n !== at) { groups.push({ at, ids: [[id, 1]], n: 1 }); continue }
        g.n++
        const e = g.ids[g.ids.length - 1], [s0, k0] = splitId(e[0]), [s1, k1] = splitId(id)
        if (s0 === s1 && k0 + e[1] === k1) e[1]++; else g.ids.push([id, 1])
      }
      if (dead) groups.reverse()
      // (the step deletes the records that it deleted then, wherever they lie by now)
      const sh = p.sheet, V0 = V, W0 = W, recs = p.recs && dead ? p.recs : dead && p.axis === 'row' && (V.sorted(sh) || W.sorted(sh)) ? one.map(([, id]): [LineId, Meant] => [id, W0.seats(sh).groups.map((g) => [g.c[0], g.c[1], V0.recordAt(sh, id, g.c[0])] as const)]).filter(([, l]) => l.length) : undefined
      if (recs?.length) p = { ...p, recs }
      V = set(V, p, ids, dead)
      W = set(W, p, groups.flatMap((g) => g.ids), dead)
      const away = groups.length ? this.awayOf(p, this.cx(V)) : {}
      groups.forEach((g, i) => {
        const q: CanvasShift = { op: 'shiftCanvas', sheet: p.sheet, axis: p.axis, at: g.at, count: dead ? -g.n : g.n, ids: g.ids, ...(recs?.length ? { recs: recs.filter(([id]) => holdsLine(g.ids, id)) } : {}), ...(p.undoes ? { undoes: true } : {}), ...(p.gone ? { gone: true } : {}), ...(!i && Object.keys(away).length ? { away } : {}) }
        out.push(q)
      })
      if (kept) this.keptNow.push({ axis: p.axis, count: kept })
    }
    return out
  }
  /** what the versions that this undo puts in were */
  private gives = new Map<string, string>()
  onKept?: (s: Kept) => void
  /** an undo step was not made: it could not have been made whole */
  onRefused?: (retyped?: { column: string; type: ColumnType }) => void
  /** has somebody else written in this sheet since it was put in, or since a step? */
  private othersIn(sh: string, m?: Mark): boolean {
    // (…or before it by its clock, and heard of only since: it is in what the step put here, and would go with that)
    const born = this.births[shNode(sh)], unheard = (r: Reg): boolean => !!m?.upTo && !!born && regNewer(r, born) && whenOf(r) > (m.upTo[byOf(r)] ?? 0)
    const n = shNode(sh), b: Reg | undefined = m ? [m.l, m.actor] : this.births[n], late = (r: Reg | undefined, at?: string): boolean => !!r && r[1] !== this.actor && r[1] !== m?.actor && (!b || regNewer(r, b) || unheard(r)) && (!at || this.echo.get(at)?.[0] !== r[0])
    if (Object.entries(this.regs).some(([node, keys]) => node !== DOC_NODE && nodeSheet(node) === sh && Object.entries(keys).some(([k, r]) => late(trueReg(r), `${node} ${k}`)))) return true
    const range = this.doc.sheets.some((s) => s.id === sh && s.kind === 'canvas') // (rows and columns of the dataset it was: `typedOn`)
    return [this.births, this.tombs].some((l) => Object.entries(l).some(([node, r]) => node !== n && node !== DOC_NODE && nodeSheet(node) === sh && !(range && (node[0] === 'c' || node[0] === 'r')) && late(r)))
      || (['row', 'col'] as const).some((ax) => this.done.some((d) => d.sh === sh && d.ax === ax && 'l' in d.s && late([d.s.l, d.s.a])))
  }
  /** what a step says was in the lines it brings back, by register (`offer`) */
  private awayOf(p: CanvasShift, cx: Codec): Record<string, unknown> {
    const n = shNode(p.sheet), out: Record<string, unknown> = { ...p.away }, unknown = (k: string): boolean => !this.said(n, k) && !this.parked(n, k)
    for (const [k, c] of Object.entries(p.restore ?? {})) {
      const id = cx.key(p.sheet, k)
      for (const pres of [false, true]) { const key = pres ? cvPKey(id) : cvKey(id); if (hasHalf(c, pres) && unknown(key)) out[key] = this.told(cx, n, cvKey(id), c, p.sheet) }
    }
    for (const [w, bag] of [['w', p.restoreSizes?.cols], ['h', p.restoreSizes?.rows]] as const) for (const [k, v] of Object.entries(bag ?? {})) { const key = cvZKey(w, cx.sizeKey(p.sheet, w + k).slice(1)); if (unknown(key)) out[key] = v }
    return out
  }
  /** lines that hold something somebody else wrote since a step */
  private filled(doc: DashDoc, sh: string, ax: AxisName, m: Mark): Set<LineId> {
    const out = new Set<LineId>(), sheet = canvasOf(doc, sh), cx = this.cx()
    if (sheet) for (const k of Object.keys(this.regs[shNode(sh)] ?? {})) {
      if (!isCvKey(k) || this.whose(m, shNode(sh), k) === null) continue
      if (k[0] === (ax === 'row' ? 'h' : 'w')) { const id = sizeLine(k[0] + cvAddr(k)), at = cx.sizeAt(sh, k[0] + cvAddr(k)); if (id !== null && at !== null && (ax === 'row' ? sheet.rows : sheet.cols)?.[at.slice(1)] !== undefined) out.add(id); continue }
      if (k[0] !== 'g' && k[0] !== 'p') continue
      const at = cx.addr(sh, cvAddr(k)), c = at === null ? undefined : sheet.cells[at], id = idsOf(cvAddr(k))
      if (c && id && Object.keys(c).some((f) => CV_PRES.has(f) === (k[0] === 'p'))) out.add(id[ax === 'row' ? 0 : 1]) // (of a sorted list the record: that is what a step takes back)
    }
    return out
  }
  /** a cell for the lines as they are now; what they cut short of it is remembered, for when it goes out */
  private cut(b: Codec, sh: string, key: string, c: CanvasCell): CanvasCell {
    const d = b.decCell(c, sh, cvAddr(key))
    if (d.lost) this.asked(shNode(sh), key, d.lost)
    return d.cell
  }
  /** (each of them once, the latest last: an undo may go back over any number of steps) */
  private asked(node: string, key: string, lost: unknown): void {
    const at = `${node} ${key}`, l = this.oldLost.get(at) ?? [], is = JSON.stringify(lost)
    this.oldLost.set(at, [...l.filter((x) => JSON.stringify(x) !== is), lost].slice(-32))
    this.prior?.set(at, lost)
  }
  /** one patch, from the places it was made in to those of now; null when nothing is left */
  private reframe(p: Patch, a: Codec, b: Codec): Patch | null {
    // (with what is known of a range that was cut short when the step was made: a line of it may be back)
    const known = (sh: string, kind: 'cell' | 'over' | 'prop', k: string, v: unknown): unknown => this.told(a, kind === 'over' ? rowNode(sh, Number(k.slice(k.indexOf(':') + 1))) : shNode(sh), kind === 'cell' ? cvKey(k) : kind === 'over' ? oKey(k.slice(0, k.indexOf(':'))) : k, v, sh)
    const cell = <T extends object>(c: T | null | undefined, self: string): T | null | undefined => (c ? b.decCell(a.encCell(c, self), self).cell : c)
    const some = (o: object): boolean => Object.keys(o).length > 0
    switch (p.op) {
      case 'setCanvasCells': {
        const cells = Object.fromEntries(Object.entries(p.cells).flatMap(([k, c]) => { const key = a.key(p.sheet, k), to = b.addr(p.sheet, key); if (to === null) this.halved++; return to === null ? [] : [[to, c && this.cut(b, p.sheet, cvKey(key), known(p.sheet, 'cell', key, c) as CanvasCell)]] })) as typeof p.cells
        // (a move that is taken back: between the same cells, wherever they are by now; or it is only what was in them)
        const go = (from: boolean, axis: AxisName, lo: number, hi: number): [number, number] | null => { const sh = from ? v!.from : v!.to, i0 = axis === 'row' ? v!.cols[0] : v!.rows[0], other = from ? i0[0] : i0[2], c = (i: number): number | null => { const to = b.addr(sh, a.key(sh, axis === 'row' ? `${colToLetters(other)}${i + 1}` : `${colToLetters(i)}${other + 1}`)); return to === null ? null : axis === 'row' ? Number(/\d+$/.exec(to)![0]) - 1 : lettersToCol(/^[A-Z]+/.exec(to)![0]) }, x = c(lo), y = c(hi); return x !== null && y !== null && y - x === hi - lo ? [x, y] : null }
        const { moved: v, ...rest } = p, runs = (l: Run[], axis: AxisName): Run[] | null => { const out = l.map(([lo, hi, to]): Run | null => { const x = go(true, axis, lo, hi), y = go(false, axis, to, to + hi - lo); return x && y ? [x[0], x[1], y[0]] : null }); return out.every((x) => x !== null) ? out as Run[] : null }, rows = v && runs(v.rows, 'row'), cols = v && runs(v.cols, 'col')
        return some(cells) ? { ...rest, cells, ...(rows && cols ? { moved: { ...v!, rows, cols } } : {}) } : null
      }
      case 'setCanvasSizes': {
        const z = (bag: Record<string, number | null> | undefined, w: 'w' | 'h') => Object.fromEntries(Object.entries(bag ?? {}).flatMap(([k, v]) => { const to = b.sizeAt(p.sheet, a.sizeKey(p.sheet, w + k)); return to === null ? [] : [[to.slice(1), v]] }))
        const cols = z(p.cols as Record<string, number | null>, 'w'), rows = z(p.rows as Record<string, number | null>, 'h')
        if (!some(cols) && !some(rows)) return null
        const { cols: _c, rows: _r, ...rest } = p
        return { ...rest, ...(some(cols) ? { cols } : {}), ...(some(rows) ? { rows } : {}) } as Patch
      }
      case 'sortCells': {
        // The records in the order they had, in the rows that they lie in now.
        const x = a.axis(p.sheet, 'row'), y = b.axis(p.sheet, 'row'), c = a.axis(p.sheet, 'col'), cols = b.axis(p.sheet, 'col').span(c.at(p.c0), c.at(p.c1))
        if (!cols) return null
        const to = p.rows.map((r, i) => [r, p.from[i]]).sort((u, v) => u[0] - v[0]).map(([, f]) => { const rec = a.lines.recordAt(p.sheet, x.at(f), c.at(p.c0)), l = b.lines.rowOf(p.sheet, rec, c.at(p.c0)); return l === null ? -1 : y.pos(l) }).filter((r) => r >= 0)
        const rows = [...to].sort((u, v) => u - v), some = to.map((f, i) => [f, rows[i]]).filter(([f, r]) => f !== r)
        return some.length ? { ...p, c0: cols[0], c1: cols[1], from: some.map(([f]) => f), rows: some.map(([, r]) => r) } : null
      }
      case 'hideLines': {
        const x = a.axis(p.sheet, p.axis), y = b.axis(p.sheet, p.axis)
        const to = (l?: Array<[number, number]>): Array<[number, number]> => (l ?? []).flatMap(([lo, hi]) => x.runs(lo, hi - lo + 1)).flatMap(([id, n]) => y.places(id, n))
        const hide = to(p.hide), show = to(p.show), { hide: _h, show: _s, ...rest } = p
        return hide.length || show.length ? { ...rest, ...(hide.length ? { hide } : {}), ...(show.length ? { show } : {}) } : null
      }
      case 'setSheetProps': {
        const props: Record<string, unknown> = {}, drop = [...(p.drop ?? [])]
        for (const [k, v] of Object.entries(p.props)) { const e = known(p.sheet, 'prop', k, v), d = b.decProp(p.sheet, k, e); if (d.lost) this.asked(shNode(p.sheet), k, e); if (d.v === undefined && v !== undefined) drop.push(k); else props[k] = d.v }
        return { ...p, props, ...(drop.length ? { drop } : {}) }
      }
      case 'setOverrides': return { ...p, v: p.v.map((c) => cell(c, p.sheet)) }
      case 'insertRows': case 'addColumn': return p.overrides ? { ...p, overrides: Object.fromEntries(Object.entries(p.overrides).map(([k, c]) => [k, cell(c, p.sheet)!])) } : p
      case 'setDocProps': {
        const names = p.props.names as Record<string, unknown> | undefined
        return names ? { ...p, props: { ...p.props, names: Object.fromEntries(Object.entries(names).map(([k, d]) => { const e = this.told(a, DOC_NODE, `names.${k}`, d, ''), to = b.decName(e); if (to.lost) this.asked(DOC_NODE, `names.${k}`, e); return [k, to.v] })) } } : p
      }
      case 'setSheet': {
        if (!p.sheet || (p as { und?: boolean }).und) return p
        const e = a.encSheet(p.sheet, (kind, k, v) => known(p.id, kind, k, v)), d = b.decSheet(e), away: Gone = { ...(p as { away?: Gone }).away }
        if (e.kind === 'canvas') { // (what is in lines deleted since has no place in it, and goes along)
          for (const [k, c] of Object.entries(e.cells)) if (b.addr(p.id, k) === null) { if (hasHalf(c, false)) away[cvKey(k)] = c; if (hasHalf(c, true)) away[cvPKey(k)] = c }
          for (const [f, w] of [['cols', 'w'], ['rows', 'h']] as const) for (const [k, v] of Object.entries(e[f] ?? {})) if (b.sizeAt(p.id, w + k) === null) away[cvZKey(w, k)] = v
        }
        for (const [kind, k, v] of d.lost) this.asked(kind === 'over' ? rowNode(p.id, Number(k.slice(k.indexOf(':') + 1))) : shNode(p.id), kind === 'cell' ? cvKey(k) : kind === 'over' ? oKey(k.slice(0, k.indexOf(':'))) : k, v)
        const sheet = d.sheet
        return { ...p, sheet, ...(Object.keys(away).length ? { away } : {}) } as Patch
      }
      default: return p
    }
  }

  /** ops from our log this version vector is missing (peer catch-up) */
  missingFor(log: Op[], vv: Record<string, number>): Op[] {
    return log.filter((o) => o.s > (vv[o.a] ?? 0))
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** The values that an edit writes, each with its register. */
function cellsOf(o: Op): Array<[string, string, unknown]> {
  if (o.op === 'cell') return o.rids.map((x, i) => [rowNode(o.sh, x), vKey(o.col), o.v[i]])
  if (o.op === 'ovr') return o.keys.flatMap((k, i) => { const c = k.slice(0, k.indexOf(':')), n = rowNode(o.sh, Number(k.slice(c.length + 1))); return [...(o.m[i] & 1 ? [[n, oKey(c), halfOf('g', o.v[i])] as [string, string, unknown]] : []), ...(o.m[i] & 2 ? [[n, oPKey(c), halfOf('p', o.v[i])] as [string, string, unknown]] : [])] })
  if (o.op === 'cvc') return o.keys.flatMap((k, i) => [...(o.m[i] & 1 ? [[shNode(o.sh), cvKey(k), halfOf('g', o.v[i])] as [string, string, unknown]] : []), ...(o.m[i] & 2 ? [[shNode(o.sh), cvPKey(k), halfOf('p', o.v[i])] as [string, string, unknown]] : [])])
  if (o.op === 'cvz') return o.keys.map((k, i) => [shNode(o.sh), cvZKey(k[0] as 'w' | 'h', k.slice(1)), o.v[i]])
  if (o.op === 'set' && o.n && o.n !== DOC_NODE && 'v' in o) return [[o.n, o.k, o.v]]
  return []
}
/** …and what is left of an edit when only some of its values are: it writes those, or it is none */
function without(o: Op, left: (v: unknown) => boolean): Op[] {
  if (o.op === 'set') return left(o.v) ? [o] : []
  if (o.op !== 'cell' && o.op !== 'ovr' && o.op !== 'cvc' && o.op !== 'cvz') return []
  const on = (o.v as unknown[]).flatMap((v, i): number[] => (left(v) ? [i] : [])), of = <T,>(l: readonly T[]): T[] => on.map((i) => l[i])
  if (!on.length) return []
  if (o.op === 'cell') return [some(o, on)]
  return [{ ...o, v: of(o.v as unknown[]), keys: of(o.keys), ...('m' in o ? { m: of(o.m) } : {}) } as Op]
}
/** which edit a value of a dataset is of, in a state (as `cellAuth` says of this one) */
function authIn(s: SyncStateJSON, node: string, col: string): Reg | undefined {
  const r = s.regs?.[node]?.[vKey(col)], b = s.rnamed?.[node]?.includes(col) ? s.births?.[node] : undefined
  return r && (!b || regNewer(r, b)) ? r : b
}
/** the note of a value, as an edit has it */
const notes = (col: string, x: Note): Pick<OpBase, 'in' | 'names'> => ({ ...(x.in === undefined ? {} : { in: { [col]: x.in } }), ...(x.as === undefined ? {} : { names: { [col]: x.as } }) })
/** a row's values and their notes, by column, as the insert of it has them */
function rowOf(l: Record<string, Val | undefined>): Pick<RinsOp, 'vals' | 'in' | 'names'> {
  const on = Object.entries(l); if (!on.length) return {}
  const all = on.map(([c, x]) => notes(c, x ?? {})), was = Object.assign({}, ...all.map((x) => x.in)) as Record<string, ColumnType>, names = Object.assign({}, ...all.map((x) => x.names)) as Record<string, Naming>
  return { vals: Object.fromEntries(on.map(([c, x]) => [c, [clone(x?.v ?? null)]])), ...(Object.keys(was).length ? { in: was } : {}), ...(Object.keys(names).length ? { names } : {}) }
}
/** the edits that write these values: one, or one for each note, for an edit has that by column */
function cellOps(base: Pick<CellOp, 'a' | 's' | 'l' | 'sh'> & Partial<CellOp>, col: string, l: ReadonlyArray<readonly [number, Val]>, age?: (rid: number) => Reg): CellOp[] {
  const by = new Map<string, Array<readonly [number, Val]>>()
  for (const e of l) { const x = e[1], k = JSON.stringify([x.in, x.as && [x.as.to]]); (by.get(k) ?? by.set(k, []).get(k)!).push(e) }
  return [...by.values()].map((g): CellOp => {
    const as = g.some(([, x]) => x.as) ? { ...g[0][1].as, ...(g[0][1].as?.of ? { of: Object.assign({}, ...g.map(([, x]) => x.as?.of)) as Record<string, string> } : {}) } : undefined
    return { ...base, op: 'cell', col, rids: g.map(([rid]) => rid), v: g.map(([, x]) => clone(x.v ?? null)), ...notes(col, { in: g[0][1].in, as }), ...(age ? { from: runsOf(g.map(([rid]) => age(rid))) } : {}) }
  })
}
/** a value that somebody asked for: its register, what it is, how to read it, and how old it is if an undo has put it back */
type Given = [string, string, Reg, unknown, (ColumnType | null)?, (Naming | null)?, Reg?]
/** what waits for its row, its column or its sheet */
type Parked = { v?: unknown; r: Reg } & Note
/** …and the edit that writes one */
function opOf(n: string, k: string, v: unknown, r: Reg, note: Note = {}): Op | null {
  const sh = nodeSheet(n), o = { a: r[1], s: 1, l: r[0] }
  if (isCmNode(n) || n[0] === 'c' || (n[0] === 's' && !isCvKey(k))) return { ...o, op: 'set', n, k, v } as Op
  if (n[0] === 'r') { const rid = Number(nodeTail(n)); return (isVKey(k) ? { ...o, op: 'cell', sh, col: keyCol(k), rids: [rid], v: [v], ...notes(keyCol(k), note) } : { ...o, op: 'ovr', sh, keys: [`${keyCol(k)}:${rid}`], v: [v], m: [oHalf(k)] }) as Op }
  if (n[0] !== 's') return null
  return (k[0] === 'g' || k[0] === 'p' ? { ...o, op: 'cvc', sh, keys: [cvAddr(k)], v: [v], m: [k[0] === 'g' ? 1 : 2] } : { ...o, op: 'cvz', sh, keys: [k[0] + cvAddr(k)], v: [v] }) as Op
}

/**
 * Every kind of state there is, and what becomes of it when a deleted sheet is left out (`withoutSheets`) and when a window
 * that has the sheet takes over a state without it (`DashSync.succeed`). Both go by this list, and it does not compile
 * with a kind missing: one that `succeed` had forgotten put columns in another order.
 *   inside: by node. Left out, and taken along. (`tombs` and `pos` of the sheet itself stay: that it is deleted, and where it stood, if that is known there)
 *   sheet:  left out and taken along too, each in its own way, in those two
 *   stays:  says nothing of what was in the sheet, and is in the state that takes over
 */
const KINDS: Record<keyof SyncStateJSON, 'inside' | 'sheet' | 'stays'> = {
  regs: 'inside', births: 'inside', tombs: 'inside', pos: 'inside', rpos: 'inside', rnamed: 'inside', stash: 'inside', gaps: 'inside', asTyped: 'inside', pending: 'inside',
  base: 'sheet', born: 'sheet', attic: 'sheet', lost: 'sheet', lines: 'sheet', mvs: 'sheet', undos: 'sheet', taken: 'sheet', ages: 'sheet', mine: 'sheet', knew: 'sheet', thin: 'sheet', less: 'sheet',
  v: 'stays', lamport: 'stays', vv: 'stays', o: 'stays', cut: 'stays', want: 'stays', backs: 'stays', hid: 'stays', had: 'stays', ver: 'stays',
}
type Inside = 'regs' | 'births' | 'tombs' | 'pos' | 'rpos' | 'rnamed' | 'stash' | 'gaps' | 'asTyped' | 'pending'
const INSIDE = Object.keys(KINDS).filter((k) => KINDS[k as keyof SyncStateJSON] === 'inside') as Inside[]
/** What such a kind says of the sheets that `of` names, and the rest. (Of the sheet itself `tombs` and `pos` stay with the rest. The edits that
 *  wait for a line of a spreadsheet stand together under the line, whatever sheets they are on: each goes by itself.) */
function parted<V>(f: Inside, m: Record<string, V>, of: (sheet: string) => boolean): { inside: Record<string, V>; rest: Record<string, V> } {
  const inside: Record<string, V> = {}, rest: Record<string, V> = {}
  for (const [n, x] of Object.entries(m)) {
    if (n[0] === 'l' && f === 'pending') {
      const l = x as unknown as Op[], on = (o: Op): boolean => { const sh = sheetOf(o); return sh !== undefined && of(sh) }, mine = l.filter(on), others = l.filter((o) => !on(o))
      if (mine.length) inside[n] = mine as unknown as V
      if (others.length) rest[n] = others as unknown as V
    } else (!(n[0] === 's' && (f === 'tombs' || f === 'pos')) && of(nodeSheet(n)) ? inside : rest)[n] = x
  }
  return { inside, rest }
}

/** A state without these deleted sheets, and without what is known of them. Whoever undoes the
 *  delete has the sheet, and a copy that lacks it asks for it (session.ts `ask`). */
export function withoutSheets<T extends SyncStateJSON>(s: T, ids: string[]): T {
  if (!ids.length) return s
  const gone = new Set(ids), not = <V,>(m: Record<string, V> | undefined, id = nodeSheet): Record<string, V> => Object.fromEntries(Object.entries(m ?? {}).filter(([k]) => !gone.has(id(k))))
  const same = (k: string): string => k, { attic, ...rest } = s, left = not(attic, same)
  // (which rows and columns they have had is no content, and what comes later names them)
  const lines = { ...s.lines }
  for (const id of ids) { const l = (attic?.[id] as CanvasSheet | undefined)?.lines; if (l) lines[id] = l as LinesJSON[string] }
  // (a move from or to one of them says nothing to anybody)
  const mvs = s.mvs?.filter((o) => !gone.has(o.sh) && !ids.some((id) => o.mv?.some((c) => c.f?.includes(JSON.stringify(id)))))
  // (a column's id may be made from its name: where it stood, and that it is deleted, go too)
  const inside = Object.fromEntries(INSIDE.filter((f) => s[f]).map((f) => [f, parted(f, s[f] as Record<string, unknown>, (id) => gone.has(id)).rest]))
  return { ...rest, ...inside, less: [...new Set([...s.less ?? [], ...ids])], ...(Object.keys(lines).length ? { lines } : {}), ...(Object.keys(left).length ? { attic: left } : {}), base: not(s.base, same),
    ...(s.born ? { born: not(s.born, same) } : {}), ...(s.lost ? { lost: not(s.lost) } : {}), ...(mvs ? { mvs } : {}), ...(s.undos ? { undos: s.undos.filter((o) => !gone.has(o.sh)) } : {}), ...(s.taken ? { taken: s.taken.filter(([sh, col]) => col === '' || !gone.has(sh)) } : {}), ...(s.ages ? { ages: s.ages.filter(([sh]) => !gone.has(sh)) } : {}), ...(s.mine ? { mine: s.mine.filter(([sh]) => !gone.has(sh)) } : {}), ...(s.knew ? { knew: s.knew.flatMap(([l, a, hv, n]): Array<[number, string, Record<string, number>, string[]]> => { const on = n.filter((x) => !gone.has(nodeSheet(x))); return on.length ? [[l, a, hv, on]] : [] }) } : {}) } as unknown as T
}

/** Is this a workbook at all, with every sheet it says it has? A peer's: nothing of it is believed.
 *  What a merge reads is looked at BEFORE anything is changed (§6.9b, rule 10). */
export function isBook(doc: unknown, state: SyncStateJSON): doc is DashDoc {
  const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
  if (!obj(doc) || hasUnsafeKeys(doc) || !Array.isArray(doc.sheets) || !doc.sheets.every(isSheet)) return false
  if (!Object.entries(doc).every(([k, v]) => k === 'sheets' || maySet(undefined, k, v))) return false
  if (state.attic !== undefined && (!obj(state.attic) || !Object.entries(state.attic).every(([id, s]) => isSheet(s) && s.id === id))) return false
  const ids = new Set([...doc.sheets.map((s) => s.id), ...Object.keys(state.attic ?? {})])
  return ids.size === doc.sheets.length + Object.keys(state.attic ?? {}).length
}

/** sheet-node keys that the payload owns wholesale: structure moves through
 *  row/column ops, never through a property register. Mirrors store.ts's
 *  `STRUCTURAL` refusal set in rowcol.ts, deliberately. */
const SHEET_STRUCTURAL = ['id', 'kind', 'columns', 'data', 'rids', 'cells'] as const

/** in what is known of a field: it was taken off */
const OFF = 'off'
/** by register key: what is in lines that are deleted */
type Gone = Record<string, unknown>
/** values on their way into one spreadsheet (`DashSync.place`) */
interface Placing { sh: string; n: string; cx: Codec; sheet: CanvasSheet | undefined; cells: Map<string, CanvasCell | null>; cols: Record<string, number | null>; rows: Record<string, number | null> }
/** what an undo step left where it is: rows, columns or cells that somebody else has written in */
export interface Kept { axis: AxisName | 'cell'; count: number }
/** what is kept with an undo step (`lineMark`) */
/** `r`: the insert that put it back, `l`: the last edit of that step */
interface Gave { r: Reg; l: number; hv: Record<string, number>; /** (what stands there has been looked at already: `mineAgain`) */ mine?: true; /** how old each value is that is given back without a time */ of?: Map<string, Reg>; /** how old what stood there was when somebody else's edit came to it: `stood` */ stood?: Map<string, Reg> }
/** what an undo step says of the rows and columns of a dataset, by position */
const ROWS_AND_COLUMNS: ReadonlySet<string> = new Set(['insertRows', 'deleteRows', 'addColumn', 'removeColumn', 'setOverrides'])
interface Mark { of: DashSync; actor: string; /** this step took another back: taken back itself, that one is done again */ back?: true; /** `DashSync.upTo` when the step was made */ upTo?: Record<string, number>; /** the first and the last stamp of the step */ from: number; l: number; before: Record<string, string>; roots: Record<string, string>; n: number; sheets: number; names?: Array<[string, string, boolean?]>; tables?: Map<string, Pick<Named, 'columns' | 'tableName'> & { rids: TableSheet['rids'] }>; prior?: Map<string, unknown>; sure?: Set<string> }
type LineStep = { order: Order; l: number; a: string } | { meant: ReadonlyArray<readonly [LineId, Said]>; l: number; a: string } | { fresh: true } | { ids: readonly LineRun[]; dead: boolean; l: number; a: string } | { block: Block } | { blocks: readonly Block[] } | { src: string; from: number; to: number; dead: boolean; l: number; a: string }
const stepped = (l: Lines, sh: string, ax: AxisName, s: LineStep): Lines => {
  if ('fresh' in s) return l.having(sh, {})
  if ('order' in s) return l.withKnown(sh, withOrder(l.known(sh), s.order))
  if ('meant' in s) return l.withKnown(sh, withMeant(l.known(sh), s.meant))
  const x: Axis = l.of(sh, ax)
  if ('blocks' in s) return l.with(sh, ax, x.withBlocks(s.blocks))
  if ('ids' in s) return l.with(sh, ax, x.withRuns(s.ids, s.dead, s.l, s.a))
  return l.with(sh, ax, 'block' in s ? x.withBlock(s.block) : x.withMark(s.src, s.from, s.to, s.dead, s.l, s.a))
}
const meantStep = (recs: ReadonlyArray<[LineId, Meant]>, l: number, a: string): LineStep => ({ meant: recs.map(([id, r]): [LineId, Said] => [id, { at: [l, a], recs: r }]), l, a })
/** the records in these rows as they show, where they are others than the rows' own */
const seenIn = (l: Lines, sh: string, ids: readonly LineRun[]): Array<[LineId, Meant]> => (l.sorted(sh) ? ids.flatMap(([id, n]) => { const [src, k] = splitId(id); return Array.from({ length: n }, (_, i) => lineId(src, k + i)) }).flatMap((id): Array<[LineId, Meant]> => { const r = l.meantBy(sh, id); return r.length ? [[id, r]] : [] }) : [])
/** lines put in or taken out by a step of undo, to ask where things are then */
const setLines = (l: Lines, p: CanvasShift, ids: readonly LineRun[], dead: boolean, next: () => number): Lines => {
  const at = next(), recs = dead && p.axis === 'row' ? p.recs ?? seenIn(l, p.sheet, ids) : []
  if (recs.length) l = stepped(l, p.sheet, p.axis, meantStep(recs, at, ''))
  return ids.reduce((x, [id, n]) => { const [src, k] = splitId(id); return stepped(x, p.sheet, p.axis, { src, from: k, to: k + n - 1, dead, l: at, a: '' }) }, l)
}
/** the block an insert brings, or null: it is there already, or it is nobody's (it hangs on a
 *  line that is not there, though it names what it waits for, or on a later one) */
function blockOf(op: LinOp, x: Axis): Block | null {
  if (x.blocks.has(op.id) || (op.after !== TOP && !x.has(op.after))) return null
  const l = op.at ?? op.l, on = typeof op.after === 'string' ? x.blocks.get(splitId(op.after)[0]) : undefined
  return on && l <= on.l ? null : { id: op.id, n: op.n, after: op.after, l, a: blockActor(op.id), ...(op.beside ? { beside: op.beside } : {}) }
}
const isName = (p: Patch): p is Extract<Patch, { op: 'setSheetProps' }> => p.op === 'setSheetProps' && typeof p.props.name === 'string' && Object.keys(p.props).length === 1 && !p.drop?.length
function inCell<T extends object>(c: T, to: (f: string) => string): T {
  let out = c as Record<string, unknown>
  for (const f of CELL_FIELDS) { const v = out[f]; if (typeof v !== 'string') continue; const n = to(v); if (n !== v) out = { ...out, [f]: n } }
  return out as T
}
/** a patch with every formula in it, and every name, put through `to` */
function inFormulas(p: Patch, to: (f: string) => string): Patch {
  const cell = <T,>(c: T): T => (c && typeof c === 'object' ? inCell(c as object, to) as T : c)
  const cells = <T,>(m: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(m).map(([k, c]) => [k, cell(c)]))
  switch (p.op) {
    case 'setCanvasCells': return { ...p, cells: cells(p.cells) }
    case 'shiftCanvas': return p.restore ? { ...p, restore: cells(p.restore) } : p
    case 'setOverrides': return { ...p, v: p.v.map(cell) }
    case 'setSheet': return p.sheet && 'cells' in p.sheet && p.sheet.cells ? { ...p, sheet: { ...p.sheet, cells: cells(p.sheet.cells as Record<string, object>) } as Sheet } : p
    case 'setDocProps': {
      if (!p.props.names || typeof p.props.names !== 'object') return p
      const names = Object.entries(p.props.names as Record<string, { ref?: unknown }>).map(([k, d]) => [k, typeof d?.ref === 'string' ? { ...d, ref: to(d.ref) } : d])
      return { ...p, props: { ...p.props, names: Object.fromEntries(names) } }
    }
    default: return p
  }
}
const blockActor = (id: string): string => id.slice(0, id.lastIndexOf('.'))
/** where an op waits for an insert that has not arrived */
const blockNode = (id: string): string => `l${NS}${id}`
/** the cell that a register is of, by key */
const ofCell = (node: string, key: string): string | undefined => (node[0] === 's' && (key[0] === 'g' || key[0] === 'p') && key[1] === NS ? cvAddr(key) : undefined)
const inGroup = (cols: Axis, g: Group, c: LineId): boolean => inGroupOf(cols, g.c, c)
const parsed = new WeakMap<object, Group[] | null>()
const groupsOf = (v: unknown): Group[] | null => { if (!v || typeof v !== 'object') return null; let g = parsed.get(v); if (g === undefined) parsed.set(v, g = readGroups(v)); return g }
const idsAt = (a1: string): [number, number] | null => idsOf(a1) as [number, number] | null
/** the same content, however its keys are ordered */
/** a value as its bare words: `Al, Bo`, `al,bo` and the list of the two are one */
// (a link's numbers are records, and no text of digits: a link to record 3 was taken for the text "3" that had stood there, and an undo put that back over it)
const plainly = (v: unknown): string => (Array.isArray(v) ? (v.some((x) => typeof x === 'number') ? JSON.stringify(v) : v.join(',')) : v === null || v === undefined ? '' : String(v)).toLowerCase().replace(/\s*,\s*/g, ',').trim()
const same = (x: unknown, y: unknown): boolean => {
  if (x === y) return true
  if (typeof x !== 'object' && typeof y !== 'object' && (typeof x === 'string' || typeof y === 'string')) return false
  const s = (_k: string, v: unknown): unknown => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([p], [q]) => (p < q ? -1 : 1))) : v)
  return JSON.stringify(x, s) === JSON.stringify(y, s)
}

/** Names and their sheets: of two with one name the first has it. A deleted one is found by its name
 *  when no other has that, but nothing is called by it: `name(id)` is of those that are shown, and
 *  of a sheet whose name another has it is nothing. */
interface Named { id: string; name: string; kind?: string; columns?: ReadonlyArray<{ id: string; name: string } & Partial<Pick<Column, 'type' | 'kind' | 'to'>>>; tableName?: string; from?: unknown }
/** …one that is about to be there: shown, whatever is known of it so far, and named when */
const tableIn = (s: Sheet): Pick<Named, 'columns' | 'tableName' | 'from'> => (s.kind === 'table' ? { columns: s.columns, tableName: s.tableName, from: s.from } : {})
/** does a patch change what the columns of a dataset are called, or which there are? */
const ofColumns = (p: Patch): boolean => p.op === 'addColumn' || p.op === 'removeColumn' || p.op === 'reorderColumns' || (p.op === 'setColumn' && 'name' in p.patch) || (p.op === 'setSheetProps' && ('tableName' in p.props || !!p.drop?.includes('tableName')))
/** the datasets that these patches do that to, as they will be */
function columnsAfter(doc: DashDoc, patches: Patch[]): Map<string, Pick<Named, 'columns' | 'tableName'>> | null {
  if (!patches.some(ofColumns)) return null
  const out = new Map<string, { columns: Array<{ id: string; name: string }>; tableName?: string }>()
  for (const p of patches) {
    if (p.op === 'setSheet') { out.delete(p.id); continue }
    if (!ofColumns(p)) continue
    const id = (p as { sheet: string }).sheet, s = tableOf(doc, id) ?? patches.flatMap((q) => (q.op === 'setSheet' && q.id === id && q.sheet?.kind === 'table' ? [q.sheet as TableSheet] : []))[0]
    if (!s) continue
    const t = out.get(id) ?? { columns: s.columns.map((c) => ({ id: c.id, name: c.name })), tableName: s.tableName }
    out.set(id, t)
    if (p.op === 'addColumn') t.columns.splice(p.at ?? t.columns.length, 0, { id: p.column.id, name: p.column.name })
    else if (p.op === 'removeColumn') t.columns = t.columns.filter((c) => c.id !== p.col)
    else if (p.op === 'reorderColumns') t.columns = p.order.flatMap((c) => t.columns.find((x) => x.id === c) ?? [])
    else if (p.op === 'setColumn') { const c = t.columns.find((x) => x.id === p.col); if (c) c.name = String(p.patch.name) }
    else if (p.op === 'setSheetProps') t.tableName = p.props.tableName as string | undefined
  }
  return out
}
/** A column's formula is known as a field of its sheet (addresses.ts `formulaKey`). */
const spot = (node: string, key: string): [string, string] => (key === 'formula' && node[0] === 'c' ? [shNode(nodeSheet(node)), formulaKey(nodeTail(node))] : [node, key])
/** may a value at this key say a reference? */
const holds = (v: unknown, key: string): boolean => typeof v === 'object' || (typeof v === 'string' && key.startsWith('formula:'))
interface Coming extends Named { put?: boolean; /** shown again: its name is no new one */ back?: true; r?: Reg }
/** Two people can give two sheets one name at the same moment. The sheet that got it first keeps it, by
 *  the stamp of the naming and then by id (`all` is in that order), and the next is "Report (2)": the
 *  same on every copy, whatever else becomes of the tabs, until somebody names one of them again. */
function apart<T extends Named>(all: readonly T[]): T[] {
  const low = (s: string): string => String(s).toLowerCase(), first = new Map<string, T>()
  for (const s of all) if (!first.has(low(s.name))) first.set(low(s.name), s)
  if (first.size === all.length) return [...all]
  const taken = new Set(first.keys())
  return all.map((s) => {
    if (first.get(low(s.name)) === s) return s
    let k = 2
    while (taken.has(low(`${s.name} (${k})`))) k++
    taken.add(low(`${s.name} (${k})`))
    return { ...s, name: `${s.name} (${k})` }
  })
}
function owners(shown: readonly Named[], gone: readonly Named[]): SheetNames {
  const by = new Map<string, string>(), of = new Map<string, string>()
  for (const l of [shown, gone]) for (const s of l) {
    const k = String(s.name).toLowerCase()
    if (by.has(k)) continue
    by.set(k, s.id)
    if (l === shown) of.set(s.id, s.name)
  }
  const flat = new Set([...shown, ...gone].filter((s) => s.kind !== undefined && s.kind !== 'canvas').map((s) => s.id))
  // datasets, by the word before `[…]`: what Excel calls it, else its name, else its id (structured.ts `tableIndex`)
  const cols = new Map<string, ColumnNames>(), tables = shown.filter((s) => s.columns && s.kind !== 'canvas'), words = new Map<string, string>(), at = new Map<string, string>(), from = new Map<string, string>()
  for (const f of [(s: Named) => s.tableName, (s: Named) => s.name, (s: Named) => s.id]) for (const s of tables) { const w = f(s); if (typeof w === 'string' && w && !words.has(w.toLowerCase())) { words.set(w.toLowerCase(), s.id); if (!at.has(s.id)) at.set(s.id, tableWord(w)) } }
  for (const s of [...tables, ...gone.filter((s) => s.columns)]) { cols.set(s.id, columnsOf(s.columns!)); if (typeof s.from === 'string') from.set(s.id, s.from) }
  const said = JSON.stringify([[...by].map(([k, id]) => [k, id, of.get(id)]).sort(), [...flat].sort(), [...cols].map(([id, c]) => [id, at.get(id), c.said]).sort()])
  return { flats: [...cols.keys()], words, table: (w) => words.get(w.toLowerCase()), word: (id) => at.get(id), columns: (id) => cols.get(id), from: (id) => from.get(id), flat: (id) => flat.has(id), id: (n) => { const id = by.get(n.toLowerCase()); return id !== undefined && of.has(id) ? id : undefined }, gone: (n) => by.get(n.toLowerCase()), name: (id) => of.get(id), all: new Map([...by].map(([k, id]) => [k, [id, of.get(id)] as const])), said, same: (o) => o.said === said }
}
/** …when that sheet is a dataset with these columns */
function asTable(l: SheetNames, s: TableSheet, cols: readonly Column[]): SheetNames {
  const word = s.tableName ?? s.name, c = columnsOf(cols)
  return { ...l, flat: (id) => id === s.id || l.flat!(id), word: (id) => (id === s.id ? tableWord(word) : l.word!(id)), columns: (id) => (id === s.id ? c : l.columns!(id)), from: (id) => (id === s.id ? s.from : l.from!(id)),
    table: (w) => l.table!(w) ?? ([word, s.name, s.id].some((x) => x.toLowerCase() === w.toLowerCase()) ? s.id : undefined) }
}
function columnsOf(list: ReadonlyArray<{ id: string; name: string }>): ColumnNames {
  const l = list.map((c) => ({ id: c.id, name: String(c.name) }))
  let words: Map<string, number> | undefined, names: Map<string, string> | undefined
  return { said: formulaNames(l).map((n, i) => `${l[i].id}\u0000${n}`).sort().join('\u0001'), // (moving a column changes no word, unless two have one name)
    at: (w) => l[(words ??= columnWords(l)).get(w.toLowerCase()) ?? -1]?.id,
    name: (id) => (names ??= new Map(formulaNames(l).map((n, i) => [l[i].id, n]))).get(id) }
}
/** What is another sheet, or is called otherwise, by the second list than by the first. */
interface Turned { names: ReadonlySet<string>; ids: ReadonlySet<string>; /** nobody had these names, and no formula says one of them */ news: boolean; /** datasets whose columns, or whose word, are others */ tables: ReadonlySet<string>; /** does a formula say one of these names? It may answer yes too often */ says(f: unknown): boolean }
function turned(old: SheetNames, now: SheetNames, strays: ReadonlySet<string>): Turned {
  const names = new Set<string>(), ids = new Set<string>()
  for (const l of [old.all!, now.all!]) for (const n of l.keys()) {
    const x = old.all!.get(n), y = now.all!.get(n)
    if (x && y && x[0] === y[0] && x[1] === y[1] && old.flat!(x[0]) === now.flat!(y[0])) continue
    names.add(n)
    if (x) ids.add(x[0])
    if (y) ids.add(y[0])
  }
  // …and the datasets that `Sales[…]` may mean, or meant
  const tables = new Set<string>(), words = new Set<string>()
  for (const id of new Set([...old.flats!, ...now.flats!])) if (old.word!(id) !== now.word!(id) || old.columns!(id)?.said !== now.columns!(id)?.said) tables.add(id)
  for (const o of [old, now]) for (const [w, id] of o.words!) if (tables.has(id)) words.add(w)
  // (`Jan!`, `'It''s'!`)
  const marks = [...names].flatMap((n) => { const q = n.split("'").join("''"); return [`${q}!`, `${q}'!`] })
  for (const id of tables) ids.add(id)
  return { names, ids, tables, news: !words.size && [...names].every((n) => !old.all!.has(n) && !strays.has(n)), says: (f) => {
    if (typeof f !== 'string') return false
    if (words.size && f.indexOf('[') >= 0) { const low = f.toLowerCase(); for (const w of words) if (low.includes(`${w}[`) || low.includes(`${w.split("'").join("''")}'[`)) return true }
    if (f.indexOf('!') < 0) return false
    if (marks.length > 40 || /\s!/.test(f)) return sheetQualifiers(f).some((q) => names.has(q.sheet.toLowerCase()))
    const low = f.toLowerCase()
    return marks.some((m) => low.includes(m))
  } }
}
/** (it may find one in quoted text, which costs a look and changes nothing) */
const QUALIFIER = /(?:'((?:[^']|'')+)'|([\p{L}_][\p{L}\p{N}_.]*))\s*!/gu
/** The names that formulas of a document say and no sheet of it has. (One that is written later is known: `LOOSE`.) */
function strays(doc: DashDoc, names: SheetNames): ReadonlySet<string> {
  const out = new Set<string>()
  let last = ''
  const f = (v: unknown): void => {
    const i = typeof v === 'string' ? v.indexOf('!') : -1
    if (i < 0 || typeof v !== 'string') return
    if (v.startsWith(last) && last.length === i + 1 && v.indexOf('!', i + 1) < 0) return // (filled down: the same up to there)
    last = v.slice(0, i + 1)
    for (const m of v.matchAll(QUALIFIER)) { const n = (m[1]?.split("''").join("'") ?? m[2]).toLowerCase(); if (!names.all!.has(n)) out.add(n) }
  }
  for (const s of doc.sheets) { const cells = (s as { cells?: Record<string, Record<string, unknown> | null> }).cells; for (const k in cells) { const c = cells[k]; if (c && typeof c === 'object') for (const x of CELL_FIELDS) f(c[x]) } }
  return out
}
/** Is what is known of a formula about one of these sheets, or names? `self`: the sheet the formula is on. */
const about = (lost: unknown, self: string, ids: ReadonlySet<string>, names?: ReadonlySet<string>): boolean => {
  if (ids.has(self)) return true
  for (const f in lost as LostCell) for (const [, c] of (lost as Record<string, Lost>)[f] ?? []) if (c[0] && (c[0][0] === LOOSE ? !!names?.has(c[0].slice(1).toLowerCase()) : ids.has(c[0]))) return true
  return false
}
/** Does it name something there was not? (asked for a hundred thousand cells) */
const isLoose = (lost: unknown): boolean => {
  if (typeof lost === 'string') return lost.indexOf('\\u0002') >= 0
  if (!lost || typeof lost !== 'object') return false
  for (const f in lost) {
    const l = (lost as Record<string, unknown>)[f]
    if (!Array.isArray(l)) { if (isLoose(l)) return true; continue }
    for (const e of l) {
      const c = Array.isArray(e) ? e[1] : undefined
      if (!Array.isArray(c)) { if (isLoose(e)) return true } else if ((typeof c[0] === 'string' && c[0][0] === LOOSE) || (typeof c[1] === 'string' && c[1].indexOf(LOOSE) >= 0)) return true
    }
  }
  return false
}
/** …and which */
function looseIn(lost: unknown): string[] {
  if (typeof lost === 'string') { // (a name's, in identities)
    if (lost.indexOf('\\u0002') < 0) return []
    try { return looseIn((JSON.parse(lost.slice(1)) as unknown[])[1]) } catch { return [] }
  }
  if (Array.isArray(lost)) return lost.flatMap((e) => (Array.isArray(e) && Array.isArray(e[1]) && typeof e[1][0] === 'string' && e[1][0][0] === LOOSE ? [e[1][0].slice(1)] : []))
  return lost && typeof lost === 'object' ? Object.values(lost).flatMap(looseIn) : []
}
/** the sheets a formula names, each as often and as it is written */
const namedIn = (f: string): string[] => { const l = sheetQualifiers(f).map((q) => q.sheet); mapRefs(f, (u) => { if (u.sheet !== undefined) l.push(u.sheet); return u.text }); return l }
/** A sheet's name written as nobody else will see it: `Jan ! B2`, `'Jan'!B2`. What is sent says which sheet and
 *  not how it was written, so what is typed is put the usual way first (as Excel does). */
/** One field written whole, read twice: of each part of it that was there already the second reading. */
function mixed(typed: unknown, stood: unknown, v: unknown, had: unknown): unknown {
  if (same(v, had)) return stood
  if (Array.isArray(typed) && Array.isArray(stood) && Array.isArray(v) && typed.length === v.length && stood.length === v.length) return typed.map((x, i) => (Array.isArray(had) && had.some((h) => same(h, v[i])) ? stood[i] : x))
  const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
  return obj(typed) && obj(stood) && obj(v) ? Object.fromEntries(Object.entries(typed).map(([k, x]) => [k, mixed(x, stood[k], v[k], obj(had) ? had[k] : undefined)])) : typed
}
const OWN_WAY = /\s!|!\s|'[A-Za-z_][\w.]*'!/
/** a formula that says sheets as `was` has them, as `now` does; one that has no name now is left */
function respelled(f: string, was: SheetNames, now: SheetNames): string {
  if (f.indexOf('!') < 0) return f
  const turn = sheetQualifiers(f).flatMap(({ sheet }) => { const id = was.id(sheet), to = id === undefined ? undefined : now.name(id); return to !== undefined && to.toLowerCase() !== sheet.toLowerCase() ? [[sheet, to] as const] : [] })
  // (by way of a name nobody has, for two that have changed places)
  turn.forEach(([a], i) => { f = renameSheetRefs(f, a, `zz_turn_${i}`) })
  turn.forEach(([, b], i) => { f = renameSheetRefs(f, `zz_turn_${i}`, b) })
  return f
}
/** when a sheet got the name it has there */
const nameOf = (s: SyncStateJSON, n: string): Reg => { const r = s.regs?.[n]?.name, b = s.births?.[n]; return r && (!b || regNewer(r, b)) ? r : b ?? r ?? [0, ''] }
const OUTLINE: Record<AxisName, 'rowOutline' | 'colOutline'> = { row: 'rowOutline', col: 'colOutline' }
/** an outline without its hidden lines, which are remembered one by one (`hid`) */
const bare = (key: string, v: unknown): unknown => {
  if ((key !== 'rowOutline' && key !== 'colOutline') || !v || typeof v !== 'object' || !('hidden' in v)) return v
  const { hidden: _, ...rest } = v as Record<string, unknown>
  return Object.keys(rest).length ? rest : undefined
}
/** …and with those of another */
const withHidden = (key: string, v: unknown, of: unknown): unknown => {
  const h = key === 'rowOutline' || key === 'colOutline' ? (of as { hidden?: unknown } | undefined)?.hidden : undefined
  return h === undefined ? v : { ...(v as object | undefined), hidden: h }
}

/** the fields of a sheet of which nothing is left on it, but something is known */
const unsaid = (lost: Record<string, unknown> | undefined, s: object): Record<string, unknown> =>
  Object.fromEntries(Object.entries(lost ?? {}).filter(([k]) => !isCvKey(k) && !(k in s) && !k.startsWith('formula:')).map(([k, v]) => [k, clone(v)]))

/** Another copy's document and state in a merge, whose places are not ours. */
class Theirs {
  readonly lines: Lines
  private readonly cx: Codec
  get codec(): Codec { return this.cx }
  private readonly lost: Record<string, Record<string, unknown>>
  private readonly doc: DashDoc
  private readonly state: SyncStateJSON
  private framed: Record<string, Record<string, unknown>> = {}
  constructor(doc: DashDoc, state: SyncStateJSON) {
    this.doc = doc
    this.state = state
    let l = Lines.fromJSON(state.lines)
    for (const s of doc.sheets) { const j = s.kind === 'canvas' && s.lines ? readLines(s.lines) : null; if (j) l = l.having(s.id, j) }
    this.lines = l
    this.cx = new Codec(this.lines, owners(doc.sheets.filter((s) => !state.attic?.[s.id]), doc.sheets.filter((s) => state.attic?.[s.id])))
    this.lost = unpackLost(state.lost, { sheets: [...doc.sheets, ...Object.values(state.attic ?? {})] })
  }
  /** one of their sheets in identities */
  sheet(id: string): Sheet | undefined {
    let s = this.doc.sheets.find((x) => x.id === id)
    if (!s) return undefined
    const n = shNode(id)
    s = { ...s, ...unsaid(this.lost[n], s) } as Sheet
    return this.cx.encSheet(s, (kind, k, v) => {
      const lost = kind === 'over' ? this.lost[rowNode(id, Number(k.slice(k.indexOf(':') + 1)))]?.[oKey(k.slice(0, k.indexOf(':')))] : this.lost[n]?.[kind === 'cell' ? cvKey(k) : k]
      return kind === 'prop' ? this.prop(id, k, v, lost) : v && typeof v === 'object' ? this.cx.encCell(v, id, lost as LostCell | undefined, kind === 'cell' ? k : undefined) : v
    })
  }
  /** Every value of one of their spreadsheets, in identities, with the edit that wrote it.
   *  `all`: also those that nobody has written since the file. */
  *values(id: string, all: boolean): Iterable<[string, unknown, Reg]> {
    const n = shNode(id), regs = this.state.regs?.[n] ?? {}, seen = new Set<string>()
    const birth = this.birth(id), auth = (k: string): Reg => { const r = regs[k]; return r && (!birth || regNewer(r, birth)) ? r : birth ?? [0, ''] }
    for (const k of Object.keys(regs)) if (isCvKey(k)) { seen.add(k); if (!birth || regNewer(regs[k], birth)) yield [k, this.value(n, k) ?? null, regs[k]]; else seen.delete(k) }
    for (const [k, e] of Object.entries(this.state.stash?.[n] ?? {})) if (isCvKey(k) && !seen.has(k) && cmpReg(e.r, auth(k)) === 0) { seen.add(k); yield [k, e.v ?? null, e.r] }
    if (!all) return
    const s = this.sheet(id)
    if (s) for (const [k, v] of valuesIn(s)) if (!seen.has(k)) yield [k, v, auth(k)]
  }
  birth(sh: string): Reg | undefined { return this.state.births?.[shNode(sh)] }
  private prop(sh: string, key: string, v: unknown, lost: unknown): unknown {
    const e = this.cx.encProp(sh, key, v)
    return lost === undefined ? e : withHidden(key, lost, e)
  }
  /** what a register of theirs stands for, in identities */
  value(node: string, key: string): unknown {
    const sh = nodeSheet(node), s = this.doc.sheets.find((x) => x.id === sh)
    if (node[0] === 'c' && !isCmNode(node)) { // (a field of a column: the sheet has some of the same name)
      const c = s?.kind === 'table' ? s.columns.find((x) => colNode(sh, x.id) === node) as unknown as Record<string, unknown> | undefined : undefined, [n, k] = spot(node, key)
      if (!c) return this.state.stash?.[node]?.[key]?.v
      return key === 'formula' && c[key] !== undefined ? this.prop(sh, k, c[key], this.lost[n]?.[k]) : c[key]
    }
    const e = this.state.stash?.[node]?.[key], r = this.state.regs?.[node]?.[key], born = this.state.births?.[node]
    // (of a cell: only while it is the last word on it. It may have been cleared since.)
    const parked = e && isCvKey(key) && cmpReg(e.r, r && (!born || regNewer(r, born)) ? r : born ?? [0, '']) !== 0 ? undefined : e?.v
    if (!s) return parked
    const enc = (c: object | undefined, lost: unknown): unknown => (c ? this.cx.encCell(c, sh, lost as LostCell | undefined, ofCell(node, key)) : undefined)
    if (node[0] === 'r') return s.kind === 'table' ? enc(s.cells?.[`${keyCol(key)}:${nodeTail(node)}`], this.lost[node]?.[oKey(keyCol(key))]) : undefined
    if (!isCvKey(key)) return this.prop(sh, key, (s as unknown as Record<string, unknown>)[key], this.lost[node]?.[key])
    if (s.kind !== 'canvas') return parked
    if (key[0] === 'w' || key[0] === 'h') {
      const at = this.cx.sizeAt(sh, key[0] + cvAddr(key))
      return at === null ? parked : (key[0] === 'w' ? s.cols : s.rows)?.[at.slice(1)]
    }
    const at = this.cx.addr(sh, cvAddr(key))
    return at === null ? parked : enc(s.cells[at], this.lost[node]?.[cvKey(cvAddr(key))])
  }
  /** their document with its addresses where OUR lines are */
  inFrameOf(sync: DashSync, names: SheetNames): DashDoc {
    // (nothing is anywhere else: what they know of their formulas holds here)
    if (this.lines.plain && sync.lines.plain && this.cx.names.same!(names)) { this.framed = this.lost; return this.doc }
    const ours = new Codec(sync.lines, names)
    const put = (n: string, k: string, v: unknown): void => { (this.framed[n] ??= {})[k] = v }
    const sheets = this.doc.sheets.map((s) => {
      const d = ours.decSheet(this.sheet(s.id)!, (k) => ((this.gone[s.id] ??= {})[k] ??= []))
      for (const [kind, k, raw] of d.lost) { const v = kind === 'prop' ? bare(k, raw) : raw; if (v !== undefined) put(kind === 'over' ? rowNode(s.id, Number(k.slice(k.indexOf(':') + 1))) : shNode(s.id), kind === 'cell' ? cvKey(k) : kind === 'over' ? oKey(k.slice(0, k.indexOf(':'))) : k, v) }
      return d.sheet
    })
    const out = { ...this.doc, sheets }
    if (this.doc.names) out.names = Object.fromEntries(Object.entries(this.doc.names).map(([k, v]) => {
      const e = this.lost[DOC_NODE]?.[`names.${k}`] ?? this.cx.encName(v), d = ours.decName(e)
      if (d.lost) put(DOC_NODE, `names.${k}`, e)
      return [k, d.v]
    })) as DashDoc['names']
    return out
  }
  /** sheet → outline → the hidden lines that are not there for us */
  private gone: Record<string, Record<string, LineRun[]>> = {}
  private hide(sync: DashSync, node: string, key: string): void {
    const l = node[0] === 's' ? this.gone[nodeSheet(node)]?.[key] : undefined
    if (l) sync.hideGone(nodeSheet(node), key, l, sync.hidSince(node, key === 'rowOutline' ? 'row' : 'col'))
  }
  /** our copy took this value of theirs, and with it what is known of it */
  take(sync: DashSync, node: string, key: string): void {
    [node, key] = spot(node, key)
    this.hide(sync, node, key)
    const v = this.framed[node]?.[key]
    if (v !== undefined) (sync.lost[node] ??= {})[key] = sync.plainly(node, clone(v))
    else if (sync.lost[node]?.[key] !== undefined) delete sync.lost[node][key]
  }
  /** (but not of a field that somebody here has set since) */
  takeProps(sync: DashSync, node: string, mine: (key: string) => boolean): void { for (const k of Object.keys(this.gone[nodeSheet(node)] ?? {})) if (!mine(k)) this.hide(sync, node, k); for (const k of new Set([...Object.keys(sync.lost[node] ?? {}), ...Object.keys(this.framed[node] ?? {})])) if (!isCvKey(k) && !mine(k)) this.take(sync, node, k) }
  takeCells(sync: DashSync, node: string): void {
    for (const k of new Set([...Object.keys(sync.lost[node] ?? {}), ...Object.keys(this.framed[node] ?? {})])) if (isCvKey(k)) this.take(sync, node, k)
  }
  takeSheet(sync: DashSync, id: string): void {
    for (const k of Object.keys(this.gone[id] ?? {})) this.hide(sync, shNode(id), k)
    for (const node of Object.keys(this.framed)) if (node !== DOC_NODE && nodeSheet(node) === id) for (const k of Object.keys(this.framed[node])) this.take(sync, node, k)
  }
}

/** It tells one text from another; it proves nothing. */
function textHash(s: string | undefined): string {
  let a = 0x811c9dc5, b = 0x1b873593
  for (let i = 0; i < (s?.length ?? 0); i++) { const c = s!.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 13) }
  return ((a >>> 0) * 1024 + ((b >>> 0) % 1024)).toString(36)
}
/** Can a value be written in this column? One that was computed until now has no place for any yet, and a
 *  value that arrives is kept, whatever the column is by then: else what is seen depends on what came first. */
function room(sheet: TableSheet, col: string): boolean {
  if (sheet.data[col]) return true
  if (!sheet.columns.some((c) => c.id === col)) return false
  sheet.data[col] = { enc: 'raw', v: new Array(rleCount(sheet.rids)).fill(null) }
  return true
}

const tableOf = (doc: DashDoc, id: string): TableSheet | undefined => {
  const s = doc.sheets.find((x) => x.id === id)
  return s && s.kind === 'table' ? s : undefined
}

/**
 * Take a removed row's cell overrides with it.
 *
 * `rowcol.deleteRowsAt` does this in the app, in the same commit, because an
 * override keyed to a rid nobody can reach is garbage that the next writer
 * inherits. The CRDT has to do it too, and not merely as tidiness: a replica
 * that wrote the override BEFORE the delete arrived would otherwise keep it
 * while a replica that got the delete first never writes it at all, and two
 * workbooks would differ by a note pinned to a row that no longer exists.
 * Deterministic given liveness, and safe because a rid is never reused.
 */
/** the row-axis twin of DashSync.killColumn (see rowcol.deleteRowsAt) */
function dropRowOverrides(doc: DashDoc, sheet: TableSheet, rids: number[]): void {
  if (!sheet.cells) return
  const doomed = new Set(rids)
  const keys = Object.keys(sheet.cells).filter((k) => doomed.has(Number(k.slice(k.indexOf(':') + 1))))
  if (!keys.length) return
  applyPatch(doc, { op: 'setOverrides', sheet: sheet.id, keys, v: keys.map(() => null), dropEmpty: true })
}

function writeKey(target: Record<string, unknown>, k: string, v: unknown): void {
  if (v === undefined) delete target[k]
  else target[k] = v
}

/** The workbook to try patches on. Its measures and views are its own: a trial that took one out took it out of the workbook on
 *  screen too, before the step itself did, which then had nothing to give back to an undo. */
const ownLists = (doc: DashDoc): DashDoc => ({ ...doc, ...(doc.measures ? { measures: { ...doc.measures } } : {}), ...(doc.views ? { views: doc.views.slice() } : {}) })

/** doc-level keys support dotted per-entry registers for the map fields, so two
 *  people adding different measures (or assets) both keep theirs. */
function writeDocKey(doc: DashDoc, k: string, v: unknown): void {
  const dot = k.indexOf('.')
  const field = dot > 0 ? k.slice(0, dot) : ''
  if (field === 'measures' || field === 'assets' || field === 'blobs' || field === 'names') {
    const map = ((doc as unknown as Record<string, Record<string, unknown>>)[field] ??= {})
    const key = k.slice(dot + 1)
    if (v === undefined) delete map[key]
    else map[key] = clone(v)
    return
  }
  writeKey(doc as unknown as Record<string, unknown>, k, v === undefined ? undefined : clone(v))
}

function readDocKey(doc: DashDoc, k: string): unknown {
  const dot = k.indexOf('.')
  const field = dot > 0 ? k.slice(0, dot) : ''
  if (field === 'measures' || field === 'assets' || field === 'blobs' || field === 'names') {
    return (doc as unknown as Record<string, Record<string, unknown> | undefined>)[field]?.[k.slice(dot + 1)]
  }
  return (doc as unknown as Record<string, unknown>)[k]
}

const remoteNode = (rdoc: DashDoc, node: string): Record<string, unknown> | undefined => {
  if (node === DOC_NODE) return rdoc as unknown as Record<string, unknown>
  const sheet = rdoc.sheets.find((s) => s.id === nodeSheet(node))
  if (!sheet) return undefined
  if (node[0] === 's') return sheet as unknown as Record<string, unknown>
  if (sheet.kind !== 'table') return undefined
  return sheet.columns.find((c) => c.id === nodeTail(node)) as unknown as Record<string, unknown> | undefined
}
const localNode = remoteNode

/**
 * Re-align a column's encoded values from the sender's row order to ours.
 *
 * A column travels with the rid list it was encoded against, because the two
 * replicas' row orders need not match — and reading a column at the wrong
 * offsets is the silent-wrong-number failure this whole app is built to
 * refuse. Rows we do not have are dropped; rows the sender lacked come out null.
 */
export function alignColumnData(data: ColumnData, from: number[], to: number[]): ColumnData {
  if (data.enc === 'pack') return data // opaque archive encoding — cannot re-index
  const at = new Map<number, number>()
  from.forEach((rid, i) => at.set(rid, i))
  if (data.enc === 'dict') {
    return { enc: 'dict', dict: data.dict.slice(), idx: to.map((rid) => { const i = at.get(rid); return i === undefined ? null : (data.idx[i] ?? null) }) }
  }
  return { enc: 'raw', v: to.map((rid) => { const i = at.get(rid); return i === undefined ? null : (data.v[i] ?? null) }) }
}

/**
 * Permute a sheet's rows into `order`.
 *
 * Rebuilds each column's index array rather than writing values one at a time:
 * a dict column keeps its dictionary (no re-interning, no dictionary growth)
 * and a raw column is one map. `pack` columns are opaque and are left ALONE —
 * store.ts refuses to write them for the same reason, and silently re-indexing
 * an archive column would misalign every value in it.
 */
/**
 * Settle a sheet's rid watermark to a value every replica agrees on.
 *
 * `nextRid` is DOCUMENT data (store.ts raises it on every insert and delete so
 * a rid is never minted twice), and a plain monotonic counter does not
 * converge: two replicas that each did a different number of structural edits
 * hold different numbers, and the documents differ forever. Measured before
 * this existed: seed 12 diverged on `nextRid` 4002 against 4001 and on nothing
 * else.
 *
 * A monotonic counter's join is MAX, and this engine already knows every rid
 * that has ever existed for a sheet — `births` keeps a register for each row
 * node whether or not it is still alive. So the converged watermark is one past
 * the largest of them, which both replicas compute identically once their
 * states agree, and which can never go below a rid that existed.
 */
function settleWatermark(sheet: TableSheet, births: Record<string, Reg>): void {
  const prefix = rowNode(sheet.id, 0).slice(0, -1)
  let hi = 0
  for (const [start, count] of sheet.rids) hi = Math.max(hi, start + count - 1)
  for (const k of Object.keys(births)) {
    if (!k.startsWith(prefix)) continue
    const rid = Number(k.slice(prefix.length))
    if (Number.isFinite(rid)) hi = Math.max(hi, rid)
  }
  sheet.nextRid = hi + 1
}

function permuteRows(sheet: TableSheet, order: number[]): void {
  const from = rleExpand(sheet.rids)
  const at = new Map<number, number>()
  from.forEach((rid, i) => at.set(rid, i))
  for (const [col, d] of Object.entries(sheet.data)) {
    if (d.enc === 'raw') sheet.data[col] = { enc: 'raw', v: order.map((rid) => { const i = at.get(rid); return i === undefined ? null : (d.v[i] ?? null) }) }
    else if (d.enc === 'dict') sheet.data[col] = { enc: 'dict', dict: d.dict, idx: order.map((rid) => { const i = at.get(rid); return i === undefined ? null : (d.idx[i] ?? null) }) }
  }
  sheet.rids = rleCompress(order)
}

/**
 * Symmetric two-sequence interleave.
 *
 * The rule may never ask which side is "local" — merge(A,B) and merge(B,A)
 * have to produce the same list, or two forks that exchange snapshots settle on
 * different row orders and never converge. So at every step the choice is made
 * from the elements themselves: an element the other list does not contain goes
 * first, and a genuine tie breaks on (birth stamp, rid), which both sides agree
 * on.
 */
export function mergeOrder(a: number[], b: number[], birthOf: (rid: number) => Reg | undefined): number[] {
  const inB = new Set(b)
  const inA = new Set(a)
  const out: number[] = []
  const taken = new Set<number>()
  let i = 0
  let j = 0
  const rank = (rid: number): string => {
    const r = birthOf(rid)
    return r ? `1${String(r[0]).padStart(12, '0')}${r[1]}${rid}` : `0${String(rid).padStart(12, '0')}`
  }
  const take = (rid: number) => { if (!taken.has(rid)) { taken.add(rid); out.push(rid) } }
  while (i < a.length || j < b.length) {
    while (i < a.length && taken.has(a[i])) i++
    while (j < b.length && taken.has(b[j])) j++
    if (i >= a.length) { if (j < b.length) take(b[j++]) ; continue }
    if (j >= b.length) { take(a[i++]); continue }
    const x = a[i]
    const y = b[j]
    if (x === y) { take(x); i++; j++; continue }
    const xShared = inB.has(x)
    const yShared = inA.has(y)
    if (xShared && !yShared) { take(y); j++; continue }
    if (!xShared && yShared) { take(x); i++; continue }
    // both exclusive, or both shared but out of order: decide from the rows
    if (rank(x) <= rank(y)) { take(x); i++ } else { take(y); j++ }
  }
  return out
}

/** indices of a longest strictly-increasing subsequence */
function longestIncreasing(keys: string[]): number[] {
  const tails: number[] = []
  const prev = new Array<number>(keys.length).fill(-1)
  for (let i = 0; i < keys.length; i++) {
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (keys[tails[mid]] < keys[i]) lo = mid + 1
      else hi = mid
    }
    if (lo > 0) prev[i] = tails[lo - 1]
    tails[lo] = i
  }
  const out: number[] = []
  let k = tails.length ? tails[tails.length - 1] : -1
  while (k >= 0) { out.push(k); k = prev[k] }
  return out.reverse()
}

/**
 * Is this patch safe to commit into a LIVE session?
 *
 * The asymmetry this closes is easy to miss and impossible to see afterwards.
 * A locally committed patch is applied by the store unconditionally — it has no
 * idea what a peer deleted — while the very same change, arriving as an op, is
 * gated by liveness on every other replica. So an edit naming a row or column
 * that is gone lands HERE and nowhere else, and the workbooks differ by a value
 * only one person can see. `applyPatch` makes it worse for cells specifically:
 * a `setCells` naming an unknown rid is silently skipped rather than refused,
 * so nothing surfaces at the call site either.
 *
 * The rule is the honest one: you cannot edit what is not there. Undo is where
 * this actually bites (its inverses were built against a document state that a
 * collaborator has since changed), which is why the session filters rather than
 * throws — a refused inverse is a lost undo step, and a divergent workbook is
 * worse.
 */
export function committable(doc: DashDoc, p: Patch): boolean {
  const table = (id: string): TableSheet | undefined => tableOf(doc, id)
  const ridOf = (k: string) => Number(k.slice(k.indexOf(':') + 1))
  const colOf = (k: string) => k.slice(0, k.indexOf(':'))
  switch (p.op) {
    case 'setCells': {
      const s = table(p.sheet)
      return !!s && (!!s.data[p.col] || s.columns.some((c) => c.id === p.col && !c.formula)) && p.rids.every((r) => rleHas(s.rids, r))
    }
    case 'setOverrides': {
      const s = table(p.sheet)
      return !!s && p.keys.every((k) =>
        rleHas(s.rids, ridOf(k)) && s.columns.some((c) => c.id === colOf(k)))
    }
    case 'insertRows': {
      const s = table(p.sheet)
      if (!s || !p.rids.every((r) => !rleHas(s.rids, r))) return false
      // Every position must be reachable AT THE MOMENT it is spliced.
      // store.ts's insertRows splices `rids` and the column arrays at `at`
      // (which Array.splice clamps) but then writes the value at the RAW
      // index, so an `at` past the end leaves a hole and a column one entry
      // longer than the sheet has rows — after which every cell below the gap
      // reads the next row's number. It is reachable exactly here: undo of a
      // row delete carries the positions the rows had, and a collaborator may
      // have removed rows since. Refusing costs one undo step.
      let n = rleCount(s.rids)
      for (const at of (p.at ?? []).slice().sort((x, y) => x - y)) {
        if (at > n) return false
        n++
      }
      return true
    }
    case 'deleteRows': return !!table(p.sheet)
    // The spreadsheet kind, and here the rule bites harder than elsewhere:
    // `applyPatch`'s `canvas()` THROWS on a sheet that is gone (or that is a
    // dataset), so an undo replaying a write into a sheet a collaborator
    // deleted would not merely diverge, it would take the commit down. Reached
    // through the same door as every other refusal: you cannot edit what is
    // not there.
    case 'setCanvasCells':
    case 'setCanvasSizes':
    case 'hideLines':
    case 'sortCells':
    case 'shiftCanvas': {
      const s = doc.sheets.find((x) => x.id === p.sheet)
      return !!s && s.kind === 'canvas'
    }
    case 'addColumn': {
      const s = table(p.sheet)
      if (!s || s.columns.some((c) => c.id === p.column.id)) return false
      // A column's values are addressed by POSITION, so an array that is not
      // exactly as long as the sheet has rows shifts every cell below the gap
      // — silently, and identically on every replica, which is worse than a
      // crash. It happens for real: `removeColumn`'s inverse carries the data
      // snapshot taken at removal, and rows may have come or gone since, so an
      // undo can restore a column that no longer fits the sheet it is going
      // back into. Refusing costs one undo step; accepting costs the numbers.
      if (!p.data) return true
      const len = p.data.enc === 'raw' ? p.data.v.length : p.data.enc === 'dict' ? p.data.idx.length : -1
      return len < 0 || len === rleCount(s.rids)
    }
    case 'removeColumn':
    case 'setColumn': return !!table(p.sheet)?.columns.some((c) => c.id === p.col)
    case 'reorderColumns': {
      const s = table(p.sheet)
      return !!s && p.order.length === s.columns.length && p.order.every((id) => s.columns.some((c) => c.id === id))
    }
    // ANY KIND, matching `applyPatch`. This asked `table(p.sheet)` — the same
    // narrowing store.ts had — so under a live session a rename of a
    // spreadsheet or a pivot was FILTERED OUT of the commit as uncommittable
    // and reported as `patch-refused`: the edit vanished locally as well as
    // remotely, which is worse than the throw it was mirroring. The question
    // this gate asks is "is the target still there?", and for a sheet-level op
    // the target is a sheet.
    case 'setSheetProps': return doc.sheets.some((s) => s.id === p.sheet)
    // a thread lives on a sheet of any kind; the sheet is the target
    case 'setComment': return doc.sheets.some((s) => s.id === p.sheet)
    // `applyPatch` REFUSES a `reorderSheets` that is not a permutation of the
    // current list, and it is right to — an id left out would delete a sheet.
    // But an undo replaying an order minted before a collaborator added or
    // removed a sheet is exactly that, and a throw out of `commit` is worse
    // than a lost undo step. Refused here, as `reorderColumns` already is.
    case 'reorderSheets':
      return p.order.length === doc.sheets.length &&
        p.order.every((id) => doc.sheets.some((s) => s.id === id))
    default: return true
  }
}

/**
 * The patches of one commit (or undo) that can be committed, each asked of the
 * document as the ones before it leave it: undoing a deleted column brings the
 * column back and then writes into it.
 */
export function committableList(doc: DashDoc, patches: Patch[]): Patch[] {
  if (patches.length < 2) return patches.map((p) => fitted(doc, p)).filter((p): p is Patch => !!p && committable(doc, p))
  // only what `committable` reads: the sheets, their rows, and which columns have data
  const view = { ...doc, sheets: doc.sheets.slice() } as DashDoc
  const edit = (id: string): TableSheet | undefined => {
    const i = view.sheets.findIndex((s) => s.id === id), s = view.sheets[i]
    if (!s || s.kind !== 'table') return undefined
    return view.sheets[i] = { ...s, columns: s.columns.slice(), data: { ...s.data } } as TableSheet
  }
  const out: Patch[] = []
  for (const patch of patches) {
    const p = fitted(view, patch)
    if (!p || !committable(view, p)) continue
    out.push(p)
    switch (p.op) {
      case 'insertRows': case 'deleteRows': {
        const s = edit(p.sheet)!, flat = rleExpand(s.rids)
        if (p.op === 'deleteRows') { const gone = new Set(p.rids); s.rids = rleCompress(flat.filter((r) => !gone.has(r))) }
        else s.rids = rleCompress([...flat, ...p.rids])
        break
      }
      case 'addColumn': { const s = edit(p.sheet)!; s.columns.push(p.column); if (p.data) s.data[p.column.id] = p.data; break }
      case 'removeColumn': { const s = edit(p.sheet)!; s.columns = s.columns.filter((c) => c.id !== p.col); delete s.data[p.col]; break }
      case 'setSheet': {
        const i = view.sheets.findIndex((s) => s.id === p.id)
        if (!p.sheet) { if (i >= 0) view.sheets.splice(i, 1) } else if (i >= 0) view.sheets[i] = p.sheet
        else view.sheets.push(p.sheet)
        break
      }
    }
  }
  return out
}

/** An undone change of type carries the column's bytes by position. Rows have come
 *  or gone since: convert the values that are there instead. */
function fitted(doc: DashDoc, p: Patch): Patch | null {
  // what comes back with a row or a column, where the other of the two is gone
  if ((p.op === 'insertRows' || p.op === 'addColumn') && p.overrides) {
    const s = tableOf(doc, p.sheet)
    const kept = Object.entries(p.overrides).filter(([k]) => (p.op === 'insertRows'
      ? s?.columns.some((c) => c.id === k.slice(0, k.indexOf(':')))
      : s && rleHas(s.rids, Number(k.slice(k.indexOf(':') + 1)))))
    if (kept.length === Object.keys(p.overrides).length) return p
    const { overrides: _o, ...rest } = p
    return (kept.length ? { ...rest, overrides: Object.fromEntries(kept) } : rest) as Patch
  }
  if (p.op !== 'setColumn' || !p.data) return p
  const s = tableOf(doc, p.sheet), d = p.data
  const n = d.enc === 'raw' ? d.v.length : d.enc === 'dict' ? d.idx.length : -1
  if (!s || n < 0 || n === rleCount(s.rids)) return p
  const { data: _d, ...rest } = p
  try {
    applyPatch({ sheets: [{ ...s, columns: s.columns.map((c) => ({ ...c })), data: { ...s.data } }] } as unknown as DashDoc, clone(rest))
  } catch { return null } // somebody typed what the old type cannot hold
  return rest
}

/** Exposed for the convergence rig, as store.ts does — not an app surface. */
export const _internals = { rleExpand, rleCompress, rleIndex, rleAt, permuteRows, longestIncreasing }

/** What somebody typed in a column that got another type meanwhile (`onTaken`), and is not in it now that everybody has heard of everything. */
export function notThere(doc: DashDoc, s: { sheet: string; said: string[]; cells?: Array<{ col: string; rid: number }> }): string[] {
  const t = tableOf(doc, s.sheet)
  if (!t || !s.cells) return s.said
  const first = s.said.length - s.cells.length // (a name or a formula stands before them)
  return s.said.filter((x, i) => { const c = s.cells![i - first], d = c && t.data[c.col]; return !d || String(readCell(d, rleIndex(t.rids, c.rid)) ?? '').slice(0, 80) !== x })
}
