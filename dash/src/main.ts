// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Boot sequence for bento/dash.
//
// Order matters: configure the app, then capture the pristine document BEFORE
// any DOM mutation — the captured copy is what gets re-serialized on save.
//
// THE BOOT DISPATCHER IS THE MOST IMPORTANT TWENTY LINES IN THE APP, because
// getting it wrong destroys data rather than merely failing. `parseDoc` returns
// a tagged result and the ONLY state that reaches the starter workbook is an
// absent or empty block. Everything else refuses, says what it found, and
// offers the bytes back untouched — because anything that failed to parse is
// somebody's data, and replacing it with an empty workbook is a loss the first
// ⌘S makes permanent.
//
// And one case the kernel cannot express: `readEmbeddedDoc` returns
// `text || null`, so "no #bento-doc element" and "element present, text node
// empty" arrive identically. Measured, past the parser's limit the block IS
// present with a zero-length text node and no throw — so that must be told
// apart HERE, where the DOM is still visible, or an oversized workbook opens
// as the starter and saves over itself.

import { columnWords } from './colnames.ts'
import { dressOfColumn, noteOf } from './looks.ts'
import { mountNotes } from './notes.ts'
import { csvOf } from './csvout.ts'
import './styles.css'
import { configureApp, appConfig } from '../../kernel/src/app.ts'
import {
  capturePristine, readEmbeddedDoc, serializeFile, serializeAuto, saveFile,
  parseEnvelope, decryptEnvelope, setEncryptionPassword, isBodySealed,
  canWriteInPlace, downloadFile, suggestedFileName, openedFileName, registerPreview,
  currentFileName, hasFileHandle,
} from '../../kernel/src/save.ts'
import { startTheme } from '../../kernel/src/theme.ts'
import { putRecovery, pruneOld, onRecoveryOff, recoveryOff, recoveryFault, noticeRecovery, onLateRecovery } from '../../kernel/src/autosave.ts'
import { FileWriteBack } from './writeback.ts'
import { mountAbout, openAbout, openSettings, openVersionHistory, rememberVersion, checkAtLaunch } from './about.ts'
import { installPalette } from './paletteui.ts'
import './palette.css'
import { freezeThroughPatch } from './panels.ts'
import { freezeAt, readFrozen } from './rowcol.ts'
import { runSql, sqlRows } from './sql.ts'
import { openSqlPanel } from './sqlpanel.ts'
import { ensureDrawable, firstDrawable } from './placement.ts'
import { isDerived, refuseDerivedWrites, liveDoc, liveSheet } from './derived.ts'
import { mountPanels, KIT, type Panels } from './panels.ts'
import { installStory, closeStoryEditor } from './story.ts'
import { Dashboard } from './dashboard.ts'
import { SyncSession } from './sync/session.ts'
import { leftOut as notValid } from './sync/origin.ts'
import { notThere, rleIndex } from './sync/crdt.ts'
import { parseRef } from './a1.ts'
import { gateKindWrites } from './kinds.ts'
import type { CanvasCell } from './model.ts'
import { text as textOf, type Clash } from './sync/clash.ts'
import { mountPresence } from './presenceui.ts'
import { mountCellHistory } from './cellhistoryui.ts'
import { ShareUi } from './shareui.ts'
import { readingCopy, inviteCopy, readerCopy, type ShareKind } from './share.ts'
import { installTopbar, shutMenus } from './topbar.ts'
import { ICONS as SHARED } from './icons.ts'
import { openDialog } from './dialog.ts'
import { leftOut } from './sound.ts'
import { ridBase, ridBlockFor, docForExport, type Repair } from './model.ts'
import { setRidBlock } from './rowcol.ts'
import { importXlsx, importedAuthor, importPatches, exportXlsx, xlsxFileName } from './xlsx.ts'
import { runPivot, mountPivot, defaultPivot, newPivotSheet, isPivotSheet, readPivotSpec, type PivotSheet, type PivotSpec } from './pivot.ts'
import './pivot.css'
import { buildPivotFields } from './pivotfields.ts'
import { placedHit, placedList } from './placedgrid.ts'
import { rangeText } from './cellrules.ts'
import { mergesOf } from './merge.ts'
import { readTemporal } from './datetime.ts'
import { cellSource, errorsIn, firstPivot, headingRow, lostName, pivotCells, pivotRef, pinned, pivotsMoved, repointed, type CellSource } from './pivotcells.ts'
import { buildSheetPreview } from './preview.ts'
import { installPrint, openPrintDialog } from './print.ts'
import { openGoalSeek } from './goalseekui.ts'
import { askExport, importStrip, showImport, type Listed } from './excellist.ts'
import { openPageSetup } from './pagesetupui.ts'
import './ask.css'
import { openColumnMenu } from './filterui.ts'
import { isEncryptionActive } from '../../kernel/src/save.ts'
import { installSaveMenu, adoptOpenedDoc, saveFresh, toast, writeExport } from './saveui.ts'
import { installNameBox } from './namebox.ts'
import { copyLanding, fileCopy, savingFor, saveRevision, type Acknowledge } from './saving.ts'
import { dismissSplash, dismissSplashNow } from './splash.ts'
import { t, intlLocale, i18nApi } from './i18n.ts'
import {
  parseDoc, docBytes, docBudget, rowCount, DOC_BUDGET_FSA, DOC_BUDGET_DOWNLOAD, FORMAT,
  type DashDoc, type ParseResult, type Column, type ColumnType, type TableSheet,
  type Sheet, type CanvasSheet,
} from './model.ts'
// THE ONE TABLE that says which toolbar actions run on which sheet kind, and
// why the others do not. It lives in tabs.ts because that is where the app
// already keeps what a KIND is (`isTable`, `isOpenable`, `describeKind`) and
// because a rig can import it with no DOM — main.ts boots on evaluation, so it
// can never be imported at all. See the block above `ACTIONS` for the rest.
import {
  ACTIONS, ACTION_IDS, actionReason, mintSheetId, mintSheetName, blankSpreadsheet, type ActionId,
  type SheetViews,
} from './tabs.ts'
// The bridge between the two kinds of sheet — pure, and tested with no DOM in
// `scripts/test-dash-promote.ts`. Everything below is the gesture; every
// decision (types, the header row, what happens to a cell formula) is there.
import {
  promoteRange, flattenToSpreadsheet, describeBox, detectHeader, trimBox, currentRegion,
  type CellBox, type CanvasView, type PromoteFinding,
} from './promote.ts'
import { calculated, editionOf, recalculate } from './calc.ts'
import { cellKey, isFormula } from './cellformula.ts'
import { Store, type Patch, setColumnType } from './store.ts'
import { installSheetFilter } from './sheetfilterui.ts'
import { movedCells, planMove } from './cellmove.ts'
import { filteredOut, followRow } from './sheetfilter.ts'
import { installMenuKeys } from './menukeys.ts'
import { installGrowth } from './growthui.ts'
import { runAt } from './outline.ts'
import { starterDoc } from './starter.ts'
import { startLine } from './startline.ts'
import { asNamed, inferComputedType, retypePatch } from './computedtype.ts'
import { validateDoc } from './validate.ts'
import { mountHelp } from './help.ts'
// The grid's three context menus, and the popover every menu in this file is
// drawn in. They live outside main.ts because main.ts BOOTS ON EVALUATION and
// so can never be imported by a rig — and a context menu whose items nothing
// asserts is exactly how findings 5 and 8 shipped. See gridmenu.ts's header.
import { sheetNames, shiftReader } from './addresses.ts'
import { working } from './working.ts'
import { popover, installGridMenus, openCanvasMenu, openCellMenu, type MenuHooks } from './gridmenu.ts'
import { keyToAction, normalize } from './select.ts'
import {
  appearancePatch, overrideKeys, ridAt, toggleTarget,
  type AppearanceField, type CellRange,
} from './cellfmt.ts'
import { rangeKeys, readAs, stylePatch } from './cellprops.ts'
import { openRemoveDuplicates, trimSelection } from './dedupeui.ts'
import { mountComments, flatComments } from './comments.ts'
import { stackBars } from '../../kernel/src/ui/stackbars.ts'
import { backupCopy, keepUnanswered, filesSeen, mountRecovery, onOtherFile, quietBar, recoveryOffNotice } from './recovery.ts'
import { withUsedWords } from './words.ts'
import { mountDropOpen } from './dropopen.ts'
import { Grid, canvasKey, formulaRefusal, coerceForColumn, CANVAS_MAX_ROWS, CANVAS_MAX_COLS } from './grid.ts'
import { placeTable, type PlaceTableArgs } from './placedui.ts'
import { askConvertToRange, commitConvertToRange, formatOrInsertTable, scriptFormatAsTable, type TableizeHost } from './tableizeui.ts'
// Flash Fill (⌘E): the program search and both kinds' plans are DOM-free in
// flashfill.ts, rigged by scripts/test-dash-flashfill.ts.
import { planCanvasFlashFill, planTableFlashFill } from './flashfill.ts'
// Paste Special and Text to Columns. Both are DOM-free decisions with their
// own rigs (scripts/test-dash-pastespecial.ts, scripts/test-dash-tocolumns.ts);
// what lives in this file is only the gesture that calls them.
import {
  planPasteSpecial, pasteSpecialItems, pickLook, canvasPastePatches, tablePastePatches,
  type Clip, type ClipCell, type PasteRefusal, type PasteSpecialItem, type PasteWhat,
} from './pastespecial.ts'
import { planTableSplit, planCanvasSplit, type SplitSpec } from './tocolumns.ts'
import { importDelimited, keptAsText } from './import.ts'
import { TYPE_LABEL } from './format.ts'
import { appendKindItems, gateKinds } from './fieldkinds.ts'
import { seenColumns as columnsSeen } from './seencolumns.ts'
import {
  defaultBinding, bindingFromSelection, renderChart, chartHeading, missingColumns, type ChartBinding,
} from './chart.ts'
import { buildChartEditor } from './chartedit.ts'
import { SheetCharts } from './sheetchartui.ts'
import { readCell } from './store.ts'
import { hiddenSet } from './rowcol.ts'
import { mountViewBar } from './viewbar.ts'
import { FUNCTIONS, dependencies, formulaSyntax, type FormulaSyntaxProblem } from './formula.ts'
import { functionPicker } from './fnpicker.ts'
import { asked, orderOf, setOrder, slashDay, type DayOrder } from './typeddays.ts'
import { keyCommands } from './keycmds.ts'
import { mountRecordCard, type RecordCard } from './recordcard.ts'
import { attachFormulaAssist } from './fnassist.ts'
import { buildScene, defaultViz3d, mountViz3d, VIZ_TITLE, VIZ_KIND_LABEL, type Viz3dBinding, type Viz3dKind } from './viz3d.ts'

/** What somebody has lost to a colleague is said until they have seen it: no other notice takes its place, and it goes when they say so (`tell`). */
const untilSeen = new WeakMap<HTMLElement, Told[]>()

// --- topbar icons -----------------------------------------------------------
//
// Every top-bar control carries an icon AND a <span> label, because that is the
// only shape that survives a narrow window: under 1280px the CSS hides the
// spans and the icons carry on alone (slides/src/styles.css does the same, and
// its comment — "labels give way, never a scrollbar" — is the whole rule). A
// label-only button has nothing left to shrink to, which is exactly how this
// bar came to be 1436px wide inside an 802px window with Save off the end.
//
// 15px box, 1.6px strokes, currentColor: they have to read at 100% and at the
// 0.45 opacity a disabled button gets.
const SVG = (d: string): string =>
  `<svg class="dx-i" viewBox="0 0 20 20" width="15" height="15" aria-hidden="true" fill="none" ` +
  `stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`

const ICON = {
  plus: SVG('<path d="M10 4v12M4 10h12"/>'),
  fx: SVG('<path d="M12 4.5h-1.2a2 2 0 0 0-2 2V16"/><path d="M6.5 9.5h5"/><path d="M13 11l4 5M17 11l-4 5"/>'),
  chart: SVG('<path d="M3.5 16.5h13"/><path d="M6.5 16.5v-5M10 16.5V5.5M13.5 16.5v-8"/>'),
  cube: SVG('<path d="M10 2.8l6 3.4v7.6l-6 3.4-6-3.4V6.2z"/><path d="M4 6.2l6 3.4 6-3.4M10 9.6v7.6"/>'),
  table: SVG('<rect x="3.2" y="4" width="13.6" height="12" rx="1.6"/><path d="M3.2 8h13.6M3.2 12h13.6M8.5 8v8"/>'),
  pivot: SVG('<rect x="3.2" y="3.2" width="13.6" height="13.6" rx="1.6"/><path d="M3.2 8h13.6M8 3.2v13.6"/>'),
  dashboard: SVG('<rect x="3.2" y="3.2" width="6" height="6" rx="1.2"/><rect x="10.8" y="3.2" width="6" height="6" rx="1.2"/>' +
    '<rect x="3.2" y="10.8" width="6" height="6" rx="1.2"/><rect x="10.8" y="10.8" width="6" height="6" rx="1.2"/>'),
  story: SVG('<rect x="2.8" y="4" width="14.4" height="9.6" rx="1.4"/><path d="M7 17h6"/>'),
  undo: SVG('<path d="M7 7H4.5V4.5"/><path d="M4.9 7.4A5.6 5.6 0 1 1 4.4 12"/>'),
  // The mirror of undo, because that is what every toolbar in the world uses
  // and a redo arrow that is not undo's reflection reads as a refresh button.
  redo: SVG('<path d="M13 7h2.5V4.5"/><path d="M15.1 7.4A5.6 5.6 0 1 0 15.6 12"/>'),
  data: SVG('<ellipse cx="10" cy="5.4" rx="5.6" ry="2.4"/><path d="M4.4 5.4v9.2c0 1.3 2.5 2.4 5.6 2.4s5.6-1.1 5.6-2.4V5.4"/><path d="M4.4 10c0 1.3 2.5 2.4 5.6 2.4s5.6-1.1 5.6-2.4"/>'),
  // Import and export get OPPOSITE arrows, not two copies of the cylinder. Four
  // rows reading "Import CSV / Export CSV / Import Excel / Export Excel" behind
  // the same glyph is four rows you have to read word by word; the arrow is
  // what lets you find the one you meant at a glance.
  imp: SVG('<path d="M10 3v8.5"/><path d="M6.6 8.2L10 11.6l3.4-3.4"/><path d="M4.2 13.6v2.2h11.6v-2.2"/>'),
  exp: SVG('<path d="M10 11.6V3.1"/><path d="M6.6 6.5L10 3.1l3.4 3.4"/><path d="M4.2 13.6v2.2h11.6v-2.2"/>'),
  save: SVG('<path d="M4.4 3.6h8.3l3.3 3.3v9.5H4.4z"/><path d="M7 3.6v4.2h5V3.6"/><path d="M7 16.4v-4.6h6v4.6"/>'),
  info: SVG('<circle cx="10" cy="10" r="7"/><path d="M10 9.2v4.4"/><path d="M10 6.6h.01"/>'),
  // A printer: the paper going in at the top, the platen, the sheet coming out.
  // Not another arrow — Import and Export own those, and a third would make the
  // menu three rows of the same glyph again.
  goal: SVG('<circle cx="10" cy="10" r="6.6"/><circle cx="10" cy="10" r="3.4"/><circle cx="10" cy="10" r=".6"/>'),
  print: SVG('<path d="M6 8V3.6h8V8"/><rect x="3.4" y="8" width="13.2" height="5.4" rx="1.2"/>' +
    '<path d="M6 11.6h8v4.8H6z"/>'),
  down: SVG('<path d="M6 8l4 4 4-4"/>'),
  // A bolt: Excel's Flash Fill glyph.
  flash: SVG('<path d="M11.2 2.6L4.6 11.2h4.8l-0.8 6.2 6.8-8.8h-4.9z"/>'),
  // A ticked box — Insert ▸ Checkbox (checkcell.ts).
  check: SVG('<rect x="3.4" y="3.4" width="13.2" height="13.2" rx="2.4"/><path d="M6.6 10.2l2.4 2.4 4.4-4.8"/>'),
  // Data ▸ Group / Ungroup: Excel's outline bracket, with a minus / a cross-out
  group: SVG('<path d="M5 4h-1.6v12H5"/><path d="M8 7h8M8 10h8M8 13h8"/>'),
  ungroup: SVG('<path d="M5 4h-1.6v12H5"/><path d="M8 7h8M8 13h8"/><path d="M13 9l3 3M16 9l-3 3"/>'),
} as const

/** A top-bar button: icon + collapsible label, the one shape the bar can shrink. */
/** The developer flag that shows the 3D tool. Read once at boot, never throws. */
const DEV_3D_KEY = 'bento-dash-dev-3d'
const dev3d = (): boolean => {
  try { return localStorage.getItem(DEV_3D_KEY) === 'on' } catch { return false }
}

const barBtn = (act: string, icon: string, label: string, tip: string, extra = ''): string =>
  `<button class="dx-btn${extra}" data-act="${act}" title="${esc(tip)}">${icon}<span>${esc(label)}</span></button>`

/** An icon-only bar button; the tooltip is its name (and its caption in ⋯). */
const iconBtn = (act: string, icon: string, tip: string): string =>
  `<button class="dx-btn" data-act="${act}" title="${esc(tip)}" aria-label="${esc(tip.split('(')[0].trim())}">${icon}</button>`

configureApp({
  appId: 'bento-dash',
  appName: 'bento/dash',
  manifestUrl: 'https://bento.page/releases/dash/manifest.json',
})

capturePristine()

// Theme: AFTER capturePristine, BEFORE the first paint — slides' two lines,
// for slides' two reasons. capturePristine clones the LIVE document and every
// save re-serializes that clone, so `data-theme` on <html> must not exist yet
// or a viewer's preference travels inside every file they save (dash measured
// exactly that once, which is why it used to theme through a transient <style>
// instead — see settings.ts). And before the paint, because applying it later
// renders the workspace light and then flips it, which reads as a bug.
startTheme()

// The file-manager thumbnail. Registered BEFORE any save can happen: a save
// that ran first would write a shell with no preview in it, and the next
// thumbnail request would show the boot splash again.
registerPreview(buildSheetPreview)

// --- boot -------------------------------------------------------------------

const blockEl = document.getElementById('bento-doc')
const embedded = readEmbeddedDoc()
const envelope = embedded ? parseEnvelope(embedded) : null

if (envelope) {
  void passwordGate(embedded!)
} else if (blockEl && embedded === null && (blockEl.textContent ?? '').length > 0) {
  // present, non-empty, and yet unreadable — the case the kernel flattens
  refuse({ ok: false, err: 'unreadable', detail: t('The document block is present but could not be read.') })
} else {
  const res = parseDoc(embedded ?? '')
  // A TEMPLATE is a tyre-kicker's document, not an owner's: it mints a fresh
  // docId on open, so it is not a file anybody has saved yet.
  if (res.ok) boot(res.doc, res.repairs, res.frozen, !res.doc.template, embedded ?? undefined)
  else if (res.err === 'empty') boot(starterDoc(), [], undefined, false, undefined, true)   // starter: never checks
  else refuse(res)
}

/**
 * A read-only map whose contents are computed the first time anything reads
 * it, and once. For values that are expensive and usually not needed.
 */
function lazyMap<K, V>(compute: () => ReadonlyMap<K, V>): ReadonlyMap<K, V> {
  let m: ReadonlyMap<K, V> | null = null
  const got = (): ReadonlyMap<K, V> => (m ??= compute())
  return {
    get: (k) => got().get(k),
    has: (k) => got().has(k),
    get size() { return got().size },
    forEach: (fn, self) => got().forEach(fn, self),
    entries: () => got().entries(),
    keys: () => got().keys(),
    values: () => got().values(),
    [Symbol.iterator]: () => got()[Symbol.iterator](),
  }
}

/**
 * The app is UP but has no workbook to expose yet — say so on `window.bento`.
 *
 * The shell's loader decides the app mounted by looking at `window.bento`; it
 * used to ask for `.doc`, which a password gate or a refusal page never has, so
 * it ran the whole app again through its next path and finally threw "every
 * loader path was refused" over the gate. `locked` is the shared signal the
 * loader accepts (slides' loader fix); `boot()` replaces the whole object.
 */
function markMountedWithoutDoc(extra: Record<string, unknown> = {}): void {
  ;(window as unknown as Record<string, unknown>).bento = { format: FORMAT, locked: true, ...extra }
}

/** An encrypted workbook: ask, then take the same boot path. */
async function passwordGate(raw: string): Promise<void> {
  document.title = appConfig().appName // neutral title while sealed, matching the saved file's title
  markMountedWithoutDoc()
  dismissSplashNow()
  document.body.innerHTML =
    `<div class="dx-gate"><h1>${esc(t('This file is encrypted.'))}</h1>` +
    `<p>${esc(t('Enter the password to open this workbook.'))}</p>` +
    `<input type="password" class="dx-title" autocomplete="current-password" style="width:100%">` +
    `<p><button class="dx-btn dx-unlock">${esc(t('Unlock'))}</button> <span class="dx-err"></span></p></div>`
  const input = document.querySelector<HTMLInputElement>('input')!
  const err = document.querySelector<HTMLElement>('.dx-err')!
  const tryUnlock = async () => {
    const env = parseEnvelope(raw)
    if (!env || !input.value) return
    const json = await decryptEnvelope(env, input.value)
    if (json === null) { err.textContent = t('Wrong password — try again'); input.select(); return }
    const res = parseDoc(json)
    if (!res.ok) { err.textContent = t('Unlocked, but the workbook inside could not be read.'); return }
    setEncryptionPassword(input.value)
    document.body.innerHTML = '<div id="app"></div>'
    boot(res.doc, res.repairs, res.frozen, true, json)   // encrypted: unambiguously somebody's file
  }
  document.querySelector('.dx-unlock')!.addEventListener('click', () => void tryUnlock())
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') void tryUnlock() })
  input.focus()
}

/**
 * The refusal surface. It never opens an editor, so nothing downstream can
 * serialize: `boot()` is where the Store, the save handler and the autosave
 * subscription are constructed, and none of them exist on this path.
 */
function refuse(res: Extract<ParseResult, { ok: false }>): void {
  // up, with nothing to open: `refused` says why `doc` is missing
  markMountedWithoutDoc({ refused: true })
  dismissSplashNow()
  const why = res.err === 'empty' ? '' : 'detail' in res ? res.detail : ''
  const found = 'found' in res && res.found ? ` (${res.found})` : ''
  document.body.innerHTML =
    `<div class="dx-gate">` +
    `<h1>${esc(t('This file could not be opened as a bento/dash workbook.'))}</h1>` +
    `<p>${esc(why)}${esc(found)}</p>` +
    `<p>${esc(t('Your data has not been changed, and this build will not write to this file. You can take the contents out below.'))}</p>` +
    `<code id="dx-raw"></code>` +
    `<button class="dx-btn" id="dx-copy">${esc(t('Copy document JSON'))}</button>` +
    `<button class="dx-btn" id="dx-download">${esc(t('Save an untouched copy'))}</button>` +
    `</div>`
  const raw = readEmbeddedDoc() ?? ''

  // THIS SCREEN SHOWED AND COPIED THE CREDENTIALS. #338 stripped `collab` from
  // About's "Copy document JSON"; this is the OTHER button with that label, and
  // it was missed because it copies the raw block rather than a stringified
  // document — so the rig, which looks for a document reaching a clipboard,
  // could not see it either.
  //
  // It matters more here than it looks. The refusal a reader actually hits is
  // `format` — a workbook written by a NEWER dash, or another Bento app — and
  // that block is perfectly good JSON with live keys in it. The screen invites
  // exactly the wrong next step twice over: it prints the text under "take the
  // contents out below", and an error screen is the thing people screenshot and
  // paste into a chat window.
  //
  // So: parse what we can and strip through the SAME `docForExport` the other
  // button uses — one stripper, and it removes rather than allow-lists. When
  // the block is not JSON at all there is nothing to strip safely, and
  // recovering the reader's data matters more than tidiness, so the raw text
  // stands and the note says what is in it. "Save an untouched copy" beside
  // this is the byte-exact route either way, which is why stripping here costs
  // nothing.
  const stripped = ((): { text: string; safe: boolean } => {
    try {
      const o: unknown = JSON.parse(raw)
      if (!o || typeof o !== 'object' || Array.isArray(o)) return { text: raw, safe: false }
      if (!('collab' in (o as Record<string, unknown>))) return { text: raw, safe: true }
      return { text: JSON.stringify(docForExport(o as never), null, 2), safe: true }
    } catch { return { text: raw, safe: false } }
  })()

  const shown = stripped.text
  document.getElementById('dx-raw')!.textContent = shown.slice(0, 4000) || t('(the document block is empty)')
  if (raw && !stripped.safe && raw.includes('"collab"')) {
    const warn = document.createElement('p')
    warn.className = 'dx-gate-warn'
    warn.textContent = t('This block is not readable as JSON, so its collaboration keys could not be removed from what is shown or copied. Use “Save an untouched copy” to keep the file, and take care where you paste this.')
    document.getElementById('dx-raw')!.after(warn)
  } else if (shown !== raw) {
    const said = document.createElement('p')
    said.className = 'dx-gate-note'
    said.textContent = t('The collaboration keys have been left out of what is shown and copied. “Save an untouched copy” keeps the file exactly as it arrived.')
    document.getElementById('dx-raw')!.after(said)
  }
  document.getElementById('dx-copy')!.addEventListener('click', () => {
    void navigator.clipboard?.writeText(shown)
  })
  document.getElementById('dx-download')!.addEventListener('click', () => {
    // the file exactly as it arrived — no parse, no re-serialize
    downloadFile(document.documentElement.outerHTML, openedFileName() ?? 'recovered.bento.html')
  })
}

// --- the app ----------------------------------------------------------------

/**
 * `saved` defaults to the SAFE answer. A workbook nobody has saved must never
 * contact the release channel (PLATFORM §5) — and the shipped shell's
 * `#bento-doc` is EMPTY, so the demo and every fresh download boot the starter
 * through that path. Defaulting to false means a new call site that forgets
 * this argument stays silent rather than phoning home.
 */
/** The tab title: neutral title while sealed, matching the saved file's title. */
function tabTitle(title: string): string {
  return isBodySealed() ? appConfig().appName : `${title} — ${appConfig().appName}`
}

function boot(doc: DashDoc, repairs: readonly Repair[], frozen?: 'policy' | 'version' | 'shared', saved = false, json?: string, example = false): void {
  document.title = tabTitle(doc.title)
  dismissSplash()

  const blankAdded = ensureDrawable(doc)
  if (frozen) delete doc.collab // it does not go live: what is on screen may lack what the file has
  const store = new Store(doc)
  gateKinds(store)   // FIRST beforePatch hook: kind columns take only their shape
  if (frozen) { store.readOnly = true; savingFor(store).letter = json }
  savingFor(store).ask = !!leftOut(doc)
  // A template mints a fresh docId on open; a read-only copy locks the store
  // (and with it the title field, which reads store.readOnly below).
  adoptOpenedDoc(doc, store)
  // A query result is recomputed from its source on every paint (derived.ts),
  // so typing into it would be an edit the next recompute discards. Refused
  // HERE, before the sync session's hook, so a refused write is never sent.
  store.beforePatch(refuseDerivedWrites(store, () =>
    toast(t('This sheet is a query result and recomputes from its source. Edit the source, or change the query with Data ▸ SQL query…'))))

  const app = document.getElementById('app')!
  app.innerHTML =
    `<header class="dx-bar">` +
    // THE HOUSE ORDER, which is slides' and spaces': identity · title ·
    // history · insert tools · … · Share · Save · language · ?. Dash used to
    // run insert → live → undo → Data → Save → settings → About → ? → a
    // version string, which read as a different product wearing the suite's
    // logo. Settings and the version moved into About (the wordmark opens it,
    // as in slides); language is the 🌐 menu, as in slides.
    //
    // THE BAR IS FITTED BY MEASURING IT (topbar.ts), not by width breakpoints:
    // labels give way first, then the wordmark, then whole groups fold into ＋
    // and ⋯. Below that floor — a 320px phone — the BAR scrolls, never the page.
    //
    // THE MARK IS THE SAME GLYPH IN EVERY BENTO APP — a bento box, one tall
    // compartment and two stacked — copied from slides' `ed-logo`. It is a real
    // button: it opens About, so it takes focus and answers Enter and Space.
    `<button type="button" class="dx-mark" data-act="about" aria-label="${esc(t('About this workbook'))}">` +
    `<svg class="dx-mark-svg" viewBox="0 0 32 32" width="20" height="20" aria-hidden="true">` +
    `<rect width="32" height="32" rx="7" fill="#16273E"/>` +
    `<rect x="5" y="5" width="7" height="22" rx="2.5" fill="#5E7699"/>` +
    `<rect x="14" y="5" width="13" height="10" rx="2.5" fill="#FF9E8A"/>` +
    `<rect x="14" y="17" width="13" height="10" rx="2.5" fill="#F0EBE0"/>` +
    `</svg>` +
    `<span class="dx-mark-t"><span class="dx-mark-b">bento</span><span class="dx-slash">/</span>dash</span>` +
    `</button>` +
    `<input class="dx-title" value="">` +
    // Phone tools: ＋ (the insert group, folded) and the history pair. The ＋
    // menu is EMPTY on a wide screen — topbar.ts moves the real insert buttons
    // into it when the bar folds, so every listener keeps working.
    `<div class="dx-phone-tools">` +
    `<div class="dx-dd dx-insert-dd dx-phone-only">` +
    `<button class="dx-btn dx-dd-trig" type="button" title="${esc(t('Insert a formula column, chart, pivot, dashboard or story'))}">` +
    `${ICON.plus}<span>${esc(t('Insert'))}</span></button>` +
    `<div class="dx-menu"></div></div>` +
    `<div class="dx-group dx-history">` +
    // Icon-only, as in slides and spaces: the arrows are the convention.
    iconBtn('undo', ICON.undo, t('Undo (⌘Z)')) +
    // ⌘⇧Z and ⌘Y both worked and the shortcut card documented them, but the bar
    // had undo alone — so a mouse user who over-undid had no way back at all.
    iconBtn('redo', ICON.redo, t('Redo (⇧⌘Z)')) +
    `</div></div>` +
    `<div class="dx-group dx-insert">` +
    barBtn('formula', ICON.fx, t('Formula'), t('Add a formula column')) +
    barBtn('table', ICON.table, t('Table'), t('Insert a new table at the selection')) +
    barBtn('chart', ICON.chart, t('Chart'), t('Chart the selection')) +
    barBtn('viz3d', ICON.cube, t('3D'), t('Plot three numeric columns in 3D')) +
    barBtn('pivot', ICON.pivot, t('Pivot'), t('Summarise this sheet as a pivot table')) +
    barBtn('dashboard', ICON.dashboard, t('Dashboard'), t('Show or hide the dashboard')) +
    barBtn('story', ICON.story, t('Story'), t('Build a data story from saved views')) +
    barBtn('checkbox', ICON.check, t('Checkbox'), t('Turn the selected cells into checkboxes, or back')) +
    // COMMENT IS A TOOL, as in slides and spaces — not a floating pill over the
    // grid that was the only way in besides a shortcut nobody could guess.
    barBtn('comment', SHARED.comment, t('Comment'), t('Comment on the selected cell (⌘⌥M)')) +
    `</div>` +
    `<div class="dx-group dx-bar-end">` +
    `<div class="dx-dd dx-data-dd">` +
    `<button class="dx-btn dx-dd-trig" data-dd="data" title="${esc(t('Import and export CSV and Excel files'))}">` +
    `${ICON.data}<span>${esc(t('Data'))}</span>${ICON.down}</button>` +
    `<div class="dx-menu">` +
    barBtn('import', ICON.imp, t('Import CSV…'), t('Add a sheet from a CSV or TSV file')) +
    barBtn('export', ICON.exp, t('Export CSV'), t('Download this sheet as CSV')) +
    `<div class="dx-menu-sep"></div>` +
    barBtn('import-xlsx', ICON.imp, t('Import Excel…'), t('Add sheets from an .xlsx workbook')) +
    barBtn('export-xlsx', ICON.exp, t('Export Excel'), t('Download this workbook as .xlsx')) +
    `<div class="dx-menu-sep"></div>` +
    // Data tools on the sheet in front of the reader (dedupeui.ts).
    barBtn('dedupe', ICON.data, t('Remove duplicates…'), t('Delete rows that repeat values in the columns you choose')) +
    barBtn('trim', ICON.data, t('Trim whitespace'), t('Remove leading, trailing and repeated spaces from the selected cells')) +
    `<div class="dx-menu-sep"></div>` +
    // PAPER IS AN EXPORT, and it belongs with the other three — print.ts says
    // why that needed a page builder rather than a stylesheet.
    barBtn('print', ICON.print, t('Print…'), t('Print the view, or save it as a PDF (⌘P)')) +
    `<div class="dx-menu-sep"></div>` +
    barBtn('sql', ICON.data, t('SQL query…'), t('Ask the workbook a question in SQL; the answer can become a live table')) +
    `<div class="dx-menu-sep"></div>` +
    // WHAT-IF, where Excel keeps it: Data ▸ What-If Analysis ▸ Goal Seek.
    barBtn('goalseek', ICON.goal, t('Goal Seek…'), t('Find the value of one cell that makes a formula reach a target')) +
    barBtn('recalc', ICON.fx, t('Recalculate everything'), t('Work out every formula of the workbook again (Ctrl+Alt+F9)')) +
    `<div class="dx-menu-sep"></div>` +
    barBtn('flashfill', ICON.flash, t('Flash Fill'), t('Fill the column from the example typed beside your data (⌘E)')) +
    `<div class="dx-menu-sep"></div>` +
    barBtn('lines', ICON.table, t('Rows and columns…'), t('Insert, delete, hide or freeze rows and columns at the selection')) +
    barBtn('group', ICON.group, t('Group'), t('Group the selected rows or columns (Alt+Shift+→)')) +
    barBtn('ungroup', ICON.ungroup, t('Ungroup'), t('Ungroup the selected rows or columns (Alt+Shift+←)')) +
    `</div></div>` +
    // Share mounts here (shareui.ts) — between the tools and Save, as in slides.
    `<span class="dx-share-slot"></span>` +
    // SAVE IS THE PRIMARY: a dark filled split button, as in slides and spaces
    // (maintainer ruling D1). It keeps its word at every width — it is the
    // control the user names when it is missing.
    // The unsaved dot badges its corner rather than floating loose in the bar.
    `<button class="dx-btn dx-btn-save" data-act="save" title="${esc(canWriteInPlace() ? t('Save — rewrite this file in place (⌘S)') : t('Save — download an updated copy (⌘S). This browser can’t rewrite the open file.'))}">` +
    `${ICON.save}<span class="dx-save-lab">${esc(t('Save'))}</span><span class="dx-dirty" hidden></span>` +
    // The write-back tag. INSIDE the button because `.dx-btn-save` is the
    // positioned box, and the tag must be absolutely positioned: appearing
    // must not move Save.
    `<span class="dx-wb" hidden></span></button>` +
    // Format: the properties panel, on a phone where its edge tab is not a
    // thing a thumb finds. Slides' Format button, in the same place.
    `<button class="dx-btn dx-format-btn dx-phone-only" type="button" title="${esc(t('Show or hide the properties panel'))}">` +
    `${SHARED.panelRight}<span>${esc(t('Format'))}</span></button>` +
    `</div>` +
    // ⋯ — empty on a wide screen; the fold parks the occasional controls here.
    `<div class="dx-dd dx-more-dd dx-phone-only">` +
    `<button class="dx-btn dx-dd-trig dx-more-trig" type="button" title="${esc(t('More actions'))}" aria-label="${esc(t('More actions'))}">` +
    `<b aria-hidden="true">⋯</b></button>` +
    `<div class="dx-menu dx-more-menu"></div></div>` +
    `</header>` +
    // THE NAME BOX (namebox.ts): type B2:C4 or a name to go there; type a new
    // name with a range selected to define it. ▾ lists names and the manager.
    `<div class="dx-formula"><input class="dx-ref" value="A1" spellcheck="false" autocomplete="off" aria-label="${esc(t('Name Box'))}">` +
    `<button class="dx-btn dx-nb-trig" type="button" title="${esc(t('Names'))}" aria-label="${esc(t('Names'))}" aria-haspopup="menu">▾</button>` +
    `<span class="dx-fx-mark">fx</span>` +
    `<textarea class="dx-fx-input" rows="1" spellcheck="false" placeholder="${esc(t('value or = formula'))}"></textarea>` +
    // THE BRIDGE, and it lives here rather than in the top bar for two reasons.
    // It is about the SELECTION, which is what this row is already about — and
    // the toolbar's `data-act` namespace is a closed table in tabs.ts that says
    // which actions run on which kind, while this control is the one thing that
    // is available on BOTH kinds and means something different on each. Its
    // label says which (`syncBridge`).
    `<button class="dx-btn dx-bridge" data-cmd="bridge" hidden style="flex:0 0 auto;margin-inline-start:8px"></button>` +
    `</div>` +
    `<div class="dx-findings" hidden></div>` +
    // the table's saved views (viewbar.ts) — chips over the grid, Airtable's bar
    `<div class="dx-viewbar" hidden></div>` +
    `<div class="dx-body"><div class="dx-grid"></div>` +
    `<div class="dx-dash" hidden></div>` +
    // THE PIVOT SHEET, drawn where the grid was. A pivot is a sheet with a tab,
    // so opening it has to look like opening a sheet — not like a side panel
    // beside some other sheet, which is where it used to live and where its
    // Grand total column ran off the edge of a 400px pane.
    `<div class="dx-pivotview" hidden><div class="dx-pivotview-head">` +
    `<span class="dx-pivotview-title"></span><span class="dx-pivotview-src"></span></div>` +
    `<div class="dx-pivotview-body"></div></div>` +
    `<div class="dx-chart" hidden><div class="dx-chart-head">` +
    `<span class="dx-chart-title"></span>` +
    `<button class="dx-btn dx-chart-kind">${esc(t('Bar'))}</button>` +
    `<button class="dx-btn dx-chart-close" title="${esc(t('Hide chart'))}">✕</button>` +
    `</div><div class="dx-chart-body"></div></div></div>` +
    `<footer class="dx-status"><span class="dx-status-view"></span>` +
    `<span class="dx-status-sum"></span></footer>`

  // 3D IS A DEVELOPER TOOL UNTIL IT EARNS A PLACE. Unlabelled blocks with the
  // camera inside a cube is not something any peer leads with, and a toolbar
  // button is a promise. Off by default, per viewer, never in the document:
  // `localStorage['bento-dash-dev-3d'] = 'on'` brings the button back. viz3d.ts
  // stays, and a story step that already holds a 3D view still plays it.
  if (!dev3d()) {
    const b3 = app.querySelector<HTMLElement>('[data-act="viz3d"]')!
    b3.hidden = true
    b3.style.display = 'none'
  }

  const titleEl = app.querySelector<HTMLInputElement>('.dx-title')!
  const dirtyEl = app.querySelector<HTMLElement>('.dx-dirty')!
  const findingsEl = app.querySelector<HTMLElement>('.dx-findings')!
  titleEl.value = doc.title
  titleEl.disabled = store.readOnly

  const refEl = app.querySelector<HTMLInputElement>('.dx-ref')!
  const fxEl = app.querySelector<HTMLTextAreaElement>('.dx-fx-input')!
  const sumEl = app.querySelector<HTMLElement>('.dx-status-sum')!
  const viewEl = app.querySelector<HTMLElement>('.dx-status-view')!

  const grid = new Grid({ el: app.querySelector<HTMLElement>('.dx-grid')!, store, sheetId: firstDrawable(doc)!.id })
  /**
   * A dataset's columns as its grid shows them, for what draws them somewhere else (a
   * chart, a pivot, a story, a dashboard): calculated, with the cells corrected by hand and
   * the ones with a formula of their own. `grid.computed` belongs to the sheet on screen and
   * is keyed by column id, so any other sheet is worked out from the document.
   */
  const seenMemo = new Map<string, { rev: number; shown: unknown; v: Map<string, unknown[]> }>()
  const seenColumns = (sheet: TableSheet): Map<string, unknown[]> => {
    const shown = sheet.id === grid.showingId() ? grid.computed as Map<string, unknown[]> : undefined, had = seenMemo.get(sheet.id)
    if (had && had.rev === editionOf(store.doc) && had.shown === shown) return had.v
    const v = shown ?? columnsSeen(store.doc, sheet)
    seenMemo.set(sheet.id, { rev: editionOf(store.doc), shown, v })
    return v
  }

  // --- can this action run on the sheet in front of the reader? ---------------
  //
  // TWO HALVES, AND BOTH ARE NEEDED. The table (tabs.ts `ACTIONS`) decides; this
  // is where its answer reaches the reader, in both the places it has to:
  //
  //   1. `gateActions` DISABLES the button and puts the reason in its tooltip,
  //      so the answer is there before the click. Never hides it: a control that
  //      vanishes reads as a bug in the app, while a greyed one that says
  //      "Charts bind to a dataset's columns — this is a spreadsheet" teaches
  //      the difference the two kinds exist to express.
  //   2. `dataset()` re-asks at the CALL SITE, because a disabled button is not
  //      a guarantee. A click can already be in flight when a collaborator's op
  //      deletes the sheet, `store.replaceDoc` swaps every sheet under the bar
  //      (About's restore, drop-open, recovery), and a menu item clicked as the
  //      grid changes sheets runs against the new one. Before this, all of those
  //      landed on `grid.sheet`, whose throw is `Uncaught Error: grid needs a
  //      table sheet` — a console line under an app whose console nobody has
  //      open, with nothing on screen at all.
  //
  // Both read the same string from the same table, so a reader who clicks
  // anyway is told exactly what the tooltip said rather than something new.

  /**
   * The pivot sheet shown in place of the grid, or null. Declared here, above
   * `shownSheet`, because while a pivot is up IT is the sheet on screen: every
   * toolbar gate reads the kind through `shownSheet`, and a Chart button lit
   * over a pivot would chart the dataset hidden underneath it.
   */
  let pivotShown: string | null = null

  /** The sheet on screen, whatever its kind — `grid.sheet` narrows and throws. */
  const shownSheet = (): Sheet | undefined =>
    store.doc.sheets.find((s) => s.id === (pivotShown ?? grid.showingId()))

  /** Its kind, or `''` when the grid points at nothing that is still there. */
  const shownKind = (): string =>
    String((shownSheet() as { kind?: unknown } | undefined)?.kind ?? '')

  /**
   * The dataset this action needs — or null, HAVING SAID WHY, through the same
   * banner every other refusal in this file uses. Never a throw, and never
   * silence: doing nothing at all is what taught people the toolbar is
   * decorative.
   */
  const dataset = (act: ActionId): TableSheet | null => {
    const sheet = shownSheet()
    if (sheet && sheet.kind === 'table') return sheet
    showFindings(findingsEl, [{
      message: actionReason(act, shownKind()) ||
        t('This action needs a dataset sheet, and the sheet on screen is not one.'),
    }])
    // The bar disagreed with the document for as long as it took to click, so
    // put it right on the way out.
    gateActions(true)
    return null
  }

  /**
   * Paint the table onto the bar.
   *
   * WORKBOOK-SCOPED ACTIONS ARE SKIPPED ENTIRELY rather than enabled: Undo,
   * Redo and Save have owners of their own (`syncHistoryButtons`, the read-only
   * lock), and a loop that wrote `disabled = false` for every ungated action
   * would light Redo up with an empty stack every time the reader changed tabs.
   *
   * Cached on the KIND, because `doc` fires on every keystroke in a cell and
   * nothing about a keystroke can change this answer.
   */
  let gatedFor: string | null = null
  const gateActions = (force = false): void => {
    const kind = shownKind()
    if (!force && kind === gatedFor) return
    gatedFor = kind
    for (const id of ACTION_IDS) {
      if (ACTIONS[id].on === 'workbook') continue
      const btn = app.querySelector<HTMLButtonElement>(`[data-act="${id}"]`)
      if (!btn) continue
      // the tooltip it was built with, kept so re-enabling can put it back
      if (btn.dataset.tip === undefined) btn.dataset.tip = btn.title
      const why = actionReason(id, kind)
      btn.disabled = !!why
      btn.title = why || (btn.dataset.tip ?? '')
    }
  }

  // --- THE BRIDGE between the two kinds -------------------------------------
  //
  // Six toolbar buttons are greyed on a spreadsheet, and every one of their
  // tooltips ends in the same sentence: charts, pivots, filters and SQL bind
  // typed COLUMNS. Without a way across, that sentence is a dead end rather
  // than an explanation — which is why docs/dash-sheet-kinds.md calls the
  // conversion, not the second kind, the actual product.
  //
  // The gesture is here; every DECISION is in promote.ts and rigged with no
  // DOM. What this code owns is the three things a pure function must not do:
  // ASK (the header row is offered, never assumed), COMMIT (one `setSheet`
  // patch, so one promotion is one press of ⌘Z), and SAY (the findings land in
  // the same banner an import's do — including the one that says the range was
  // copied and not moved).
  const bridgeBtn = app.querySelector<HTMLButtonElement>('.dx-bridge')!

  // Cached per document change, because the LABEL needs it: a spreadsheet cell
  // holding a formula stores no value, so without the computed map a block of
  // formulas reads as blank and `currentRegion` would stop at its edge.
  let cvValues: { id: string; values: ReadonlyMap<string, unknown>; spills?: ReadonlyMap<string, unknown> } | null = null
  const canvasView = (cv: CanvasSheet): CanvasView => {
    if (cvValues?.id !== cv.id) {
      // COMPUTED ON FIRST READ, not here. The label runs on every keystroke
      // and selection change, and most of them stand on a blank cell or on
      // values that are not formulas, so `currentRegion` never asks for a
      // computed value; recalculating the workbook anyway cost about a second
      // per keystroke on a 500k-cell spreadsheet. Same values, same document:
      // every caller reads the view in the same synchronous turn it asks for
      // it, and a document change drops this cache.
      let rc: { values: Map<string, unknown>; spills?: NonNullable<typeof cvValues>['spills'] } | undefined | null = null
      const compute = () => {
        if (rc !== null) return rc
        // GUARDED ON THIS SHEET HAVING A FORMULA AT ALL, exactly as
        // `Grid.cvRefresh` is guarded, and for a sharper reason here: this runs
        // on every keystroke, and `workbookSources` scans a DATASET sheet rows ×
        // columns for its cell formulas. A workbook with a 100k-row dataset in it
        // would pay that scan to re-letter a label.
        const live = Object.keys(cv.cells).some((k) => isFormula(cv.cells[k]?.f))
        return (rc = !live ? undefined : calculated(store.doc).get(cv.id))
      }
      cvValues = {
        id: cv.id, values: lazyMap(() => compute()?.values ?? new Map()),
        get spills() { return compute()?.spills },
      }
    }
    const held = cvValues
    // `spills` stays lazy too: reading it here would run the recalculation the
    // label exists to avoid.
    return { cells: cv.cells, computed: held.values, get spills() { return held.spills } }
  }

  /**
   * The range a promotion would take.
   *
   * A DRAGGED RANGE IS OBEYED; a single cell asks for the block it is standing
   * in (`currentRegion`), because clicking in a table and asking for the table
   * is the gesture people make and dragging over four hundred rows is not.
   */
  const bridgeBox = (cv: CanvasSheet): CellBox => {
    const b = normalize(grid.sel.active)
    if (b.top !== b.bottom || b.left !== b.right) return b
    return currentRegion(canvasView(cv), { row: b.top, col: b.left })
  }

  /** What the button says, which is different on each kind and hidden on the rest. */
  const syncBridge = (): void => {
    const sheet = shownSheet()
    if (sheet?.kind === 'canvas') {
      bridgeBtn.hidden = false
      bridgeBtn.textContent = t('Make {range} a dataset', { range: describeBox(bridgeBox(sheet as CanvasSheet)) })
      bridgeBtn.title = t('Infer a type for each column and add a dataset sheet. The spreadsheet keeps these cells — the dataset is a copy of them.')
      return
    }
    if (sheet?.kind === 'table') {
      bridgeBtn.hidden = false
      bridgeBtn.textContent = t('Open as a spreadsheet')
      bridgeBtn.title = t('A flat, cell-by-cell COPY, for the one calculation a column cannot express. The dataset stays the live one.')
      return
    }
    // A pivot or a view is derived from a dataset already; there is nothing for
    // this control to mean, so it goes rather than lying about being available.
    bridgeBtn.hidden = true
  }
  bridgeBtn.addEventListener('click', () => {
    const sheet = shownSheet()
    const r = bridgeBtn.getBoundingClientRect()
    if (sheet?.kind === 'canvas') openPromote(sheet as CanvasSheet, r.left, r.bottom + 6)
    else if (sheet?.kind === 'table') openFlatten(sheet, r.left, r.bottom + 6)
  })

  /** Add a sheet after the one it came from, in ONE patch: one promotion, one undo. */
  const addSheet = (after: string, sheet: Sheet, findings: PromoteFinding[]): void => {
    const at = store.doc.sheets.findIndex((s) => s.id === after) + 1
    store.commit({ op: 'setSheet', id: sheet.id, sheet, at })
    grid.setSheet(sheet.id)
    // WHAT COULD BE WRONG GOES FIRST. Every line in this banner looks the same,
    // and a promotion emits both kinds: "3 values could not be read as number"
    // needs a decision, "the range is still on the spreadsheet" is reassurance.
    // Printed in emission order the reassurance sits on top and the reader
    // stops there. Stable within each group, so the order promote.ts chose —
    // which is column order — survives.
    showFindings(findingsEl, [
      ...findings.filter((f) => f.severity === 'suspicious'),
      ...findings.filter((f) => f.severity !== 'suspicious'),
    ])
  }

  /**
   * The header question, in front of the reader with the answer already filled
   * in and the reasoning beside it.
   *
   * `detectHeader` is only sure when something CHANGES between the first row
   * and the rest, and a block that is text all the way down is exactly where a
   * silent guess names a column "12400" or eats a row of data. So the guess is
   * shown, it says why, and it is one click to disagree with.
   */
  function openPromote(cv: CanvasSheet, x: number, y: number): void {
    if (refuseWrite(findingsEl, store)) return
    const v = canvasView(cv)
    const box = bridgeBox(cv)
    const trimmed = trimBox(v, box) ?? box
    const guess = detectHeader(v, trimmed)
    const el = popover(x, y, [
      `<div style="padding:6px 10px;font-weight:600">${esc(t('Make {range} a dataset', { range: describeBox(trimmed) }))}</div>`,
      `<label style="display:flex;gap:8px;align-items:flex-start;padding:4px 10px 8px;cursor:pointer">`,
      `<input type="checkbox" class="dx-hdr"${guess.header ? ' checked' : ''} style="margin-top:3px">`,
      `<span><span>${esc(t('The first row holds the column names'))}</span>`,
      `<span style="display:block;opacity:.7;font-size:11px;margin-top:2px">${esc(guess.why)}</span></span></label>`,
      `<div style="padding:0 10px 8px;opacity:.7;font-size:11px;max-width:260px">`,
      `${esc(t('The spreadsheet keeps these cells. Formulas pointing into the range still work, and the dataset is a copy taken now.'))}</div>`,
      `<button class="dx-go">${esc(t('Make dataset'))}</button>`,
    ].join(''))
    el.querySelector<HTMLElement>('.dx-go')!.onclick = () => {
      const header = el.querySelector<HTMLInputElement>('.dx-hdr')!.checked
      el.remove()
      const id = mintSheetId(store.doc)
      const r = promoteRange(v, box, {
        sheetId: id,
        name: mintSheetName(store.doc, t('{name} dataset', { name: cv.name })),
        header, from: cv.name, at: new Date().toISOString(),
      })
      // A REFUSAL IS A SENTENCE, never a silence and never a throw: an empty
      // selection and a one-row block read as a header both come back here.
      if (!r.ok) { showFindings(findingsEl, [{ message: r.message }, ...r.findings]); return }
      addSheet(cv.id, r.sheet, r.findings)
    }
  }

  /**
   * The other direction, and the reason the round trip is the product: a
   * dataset cannot express "one weird number in the corner", and reaching for
   * Excel to get it is how people stop using the tool that has their data.
   *
   * IT IS A COPY AND THE POPOVER SAYS SO BEFORE IT IS MADE, not only in the
   * findings afterwards. A link back that silently went stale would be worse
   * than a copy that is honest about being one — the same reasoning promotion
   * makes in the other direction.
   */
  function openFlatten(sheet: TableSheet, x: number, y: number): void {
    if (refuseWrite(findingsEl, store)) return
    const el = popover(x, y, [
      `<div style="padding:6px 10px;font-weight:600">${esc(t('Open "{name}" as a spreadsheet', { name: sheet.name }))}</div>`,
      `<label style="display:flex;gap:8px;align-items:center;padding:4px 10px 8px;cursor:pointer">`,
      `<input type="checkbox" class="dx-hdr" checked>`,
      `<span>${esc(t('Write the column names into row 1'))}</span></label>`,
      `<div style="padding:0 10px 8px;opacity:.7;font-size:11px;max-width:260px">`,
      `${esc(t('A COPY, as the dataset is right now. Editing it does not change the dataset, and the dataset does not update it.'))}</div>`,
      `<button class="dx-go">${esc(t('Make spreadsheet copy'))}</button>`,
    ].join(''))
    el.querySelector<HTMLElement>('.dx-go')!.onclick = () => {
      const header = el.querySelector<HTMLInputElement>('.dx-hdr')!.checked
      el.remove()
      const id = mintSheetId(store.doc)
      const r = flattenToSpreadsheet(sheet, {
        sheetId: id,
        name: mintSheetName(store.doc, t('{name} copy', { name: sheet.name })),
        // A calculated column stores no values — without this the copy is a
        // column of blanks under a header that promises numbers.
        computed: sheet.id === grid.showingId() ? grid.computed : columnsSeen(store.doc, sheet),
        header,
      })
      addSheet(sheet.id, r.sheet, r.findings)
    }
  }

  // --- the formula bar and the status bar, both driven by the selection
  const nameBox = installNameBox(refEl, app.querySelector<HTMLButtonElement>('.dx-nb-trig')!, store, grid,
    { notice: (m) => toast(m) })
  grid.onSelectionChange = (summary, ref, value) => {
    nameBox.show(ref)
    if (document.activeElement !== fxEl) { fxEl.value = value; fxTall() }
    sumEl.textContent = summary
    // The label names the RANGE, so it is wrong the moment the selection moves.
    syncBridge()
  }
  // A formula the grid will not take keeps the bar OPEN with the reason under
  // it (finding 3.4) — the same refusal the in-cell editor makes. Escape
  // abandons the edit and puts the cell's own contents back.
  let fxValueAtFocus = '', fxAway = false, fxHeld = '', fxWrite: (text: string) => string | null = () => null
  /** as many lines as the text has, while somebody is in it; over the grid, which stays where it is */
  const fxTall = (): void => {
    const n = document.activeElement === fxEl ? Math.min(8, fxEl.value.split('\n').length) : 1
    fxEl.style.setProperty('--lines', String(n))
    if (n === 1) fxEl.scrollTop = 0
  }
  const fxTipClear = () => {
    fxEl.classList.remove('dv-refused')
    fxEl.removeAttribute('aria-invalid')
    document.querySelector('.dx-fx-tip')?.remove()
  }
  // The same function list, argument tooltip and F4 as the cell editor.
  attachFormulaAssist(fxEl, (x) => (x === fxEl ? fxEl : null))
  // (back from another window it is the same edit still)
  fxEl.addEventListener('focus', () => { if (fxAway) { fxAway = false; return } fxValueAtFocus = fxEl.value; fxWrite = grid.barWrites() })
  fxEl.addEventListener('input', () => { fxTipClear(); fxTall() })
  fxEl.addEventListener('focus', fxTall)
  fxEl.addEventListener('blur', () => setTimeout(fxTall))
  grid.holdCursor = () => document.activeElement === fxEl
  grid.bar = fxEl
  const fxRefused = (why: string): void => {
    fxTipClear()
    fxEl.classList.add('dv-refused')
    fxEl.setAttribute('aria-invalid', 'true')
    const tip = document.createElement('div')
    tip.className = 'dg-refuse-tip dx-fx-tip'
    tip.setAttribute('role', 'alert')
    tip.textContent = `${why} ${t('Press Esc to cancel.')}`
    const r = fxEl.getBoundingClientRect()
    tip.style.left = `${Math.round(r.left)}px`
    tip.style.top = `${Math.round(r.bottom + 4)}px`
    document.body.appendChild(tip)
  }
  /** What is typed in the bar goes into its cell, whatever the bar is left for: another cell, a tab, a menu, Save, closing the window. It
   *  was lost without a word, but for Enter. False: it cannot be entered, and the bar stays open and says why. */
  const fxEnter = (): boolean => {
    if (fxEl.value === fxValueAtFocus) return true
    const why = fxWrite(fxEl.value)
    if (why !== null) {
      // (a column's formula holds nobody for ever: said once, and whoever goes on finds it in the strip)
      const what = `${grid.showingId()} ${fxEl.value}`
      if (grid.canvas || what !== fxHeld) { fxHeld = what; fxRefused(why); return false }
      showFindings(findingsEl, [{ message: t('Not entered: {what}', { what: `“${fxEl.value}”. ${why}` }) }])
      fxEl.value = fxValueAtFocus
      fxTipClear()
    }
    fxHeld = ''
    fxValueAtFocus = fxEl.value
    return true
  }
  /** its cell is gone, and what was typed is said elsewhere */
  const fxDrop = (): void => { fxValueAtFocus = fxEl.value; fxTipClear(); fxEl.blur(); fxAway = false } // (no blur is told while another window is in front)
  // 3/4/2026 is two days: said once in a workbook, and whoever says which it is has said it for what they type here from then on
  const askDayOrder = (text: string, to: ((order: DayOrder) => void) | null): void => {
    const both = slashDay(text), id = store.doc.docId, iso = both?.dmy ?? both?.mdy
    if (!both || !iso) return
    const say = (d: string): string => new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`))
    const pick = (order: DayOrder, words: string, day: string | null): { label: string; run: () => void } => ({
      label: day ? `${words}: ${say(day)}` : words,
      run: () => { setOrder(id, order); to?.(order); toast(order === 'dmy' ? t('Typed here, the day comes first now.') : t('Typed here, the month comes first now.')) },
    })
    showFindings(findingsEl, [{
      message: to ? t('“{text}” was kept as text, because the day or the month can come first. Type {iso}, or say how you write days in this workbook on this computer.', { text, iso: iso.slice(0, 10) })
        : t('In a day like {text}, which comes first when you type it in this workbook on this computer?', { text }),
      actions: [pick('dmy', t('Day first'), both.dmy), pick('mdy', t('Month first'), both.mdy)],
    }])
  }
  grid.dayOrder = () => orderOf(store.doc.docId)
  grid.onTwoDays = (text, to) => { const id = store.doc.docId; if (asked(id)) return; setOrder(id, 'asked'); askDayOrder(text, to) }
  grid.columnFormula = (sheet, col, text) => {
    const why = columnProblem(sheet, asNamed(sheet), col, text), expr = text.trim().replace(/^=\s*/, '')
    if (why === null && expr !== col.formula) setFormula(store, sheet, col, expr)
    return why
  }
  grid.leaveBar = () => document.activeElement !== fxEl || fxEnter()
  fxEl.addEventListener('blur', () => {
    if (document.activeElement === fxEl) { fxAway = true; return } // (another window is in front)
    fxAway = false
    fxTipClear()
    if (!fxEnter()) { setTimeout(() => { fxAway = true; fxEl.focus() }); return }
    grid.pointed()
    if (!store.doc.sheets.some((x) => x.id === grid.showingId())) return // (gone: another one is shown in a moment)
    grid.settleCursor()
    grid.announce()
  })
  // BEFORE THE PRESS DOES ANYTHING: the cell that was pressed is the cursor's by the time the bar is left.
  const fxPress = (e: Event): void => {
    const on = e.target instanceof Element ? e.target : null
    if (document.activeElement !== fxEl || !on || on === fxEl || on.closest('.dx-ac, .dx-ac-tip')) return
    if (grid.isPointing() && on.closest('.dg-cell[data-ci], .dx-tab')) return // (it puts its address into the formula)
    if (on.closest('.ol-btn')) return // (folding a group leaves the bar open, and is drawn anew by an edit: the click would be lost)
    if (fxEnter()) return
    const stop = (x: Event): void => { x.preventDefault(); x.stopImmediatePropagation() }, all = ['mousedown', 'mouseup', 'click', 'contextmenu', 'dblclick']
    stop(e)
    for (const k of all) window.addEventListener(k, stop, true)
    const end = (): void => { setTimeout(() => { for (const k of all) window.removeEventListener(k, stop, true) }, 60) }
    window.addEventListener('pointerup', end, { capture: true, once: true }); window.addEventListener('pointercancel', end, { capture: true, once: true })
  }
  window.addEventListener('pointerdown', fxPress, true)
  fxEl.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      fxEl.value = fxValueAtFocus
      fxTipClear()
      fxEl.blur()
      return
    }
    // (what cannot be entered stays in the bar, and says why; the rest is saved. A print without it would be wrong.)
    if ((e.metaKey || e.ctrlKey) && /^[sp]$/i.test(e.key)) { if (!fxEnter() && e.key.toLowerCase() === 'p') { e.preventDefault(); e.stopPropagation() } return }
    // (nothing typed, nothing entered: somebody else may have written there meanwhile)
    if (e.key === 'Enter' && e.isComposing) return
    if (e.key === 'Enter') e.preventDefault()
    if (e.key === 'Enter' && e.altKey) { fxEl.setRangeText('\n', fxEl.selectionStart, fxEl.selectionEnd, 'end'); grid.pointed(); fxEl.dispatchEvent(new InputEvent('input', { bubbles: true })); return }
    if (e.key === 'Enter' && fxEl.value === fxValueAtFocus) { fxEl.blur(); return }
    if (e.key !== 'Enter') { if (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete') grid.pointed(); return }
    const why = fxWrite(fxEl.value)
    if (why !== null) { e.preventDefault(); fxRefused(why); return }
    fxValueAtFocus = fxEl.value
    fxEl.blur()
  })

  // --- the filter and sort menu, hung off each column header's caret
  // What the status bar says about the VIEW. The grid owns the text, because
  // the grid owns the view, and it announces from every path that changes one —
  // a sort, a filter, a clear, a sheet switch. `showView()` used to have a
  // single caller inside the filter menu, so the line describing the view went
  // stale the moment the view changed by any other route: "4 of 8 rows" was
  // observed sitting under a different sheet entirely.
  grid.onViewChange = (text) => { viewEl.textContent = text }
  // BOTH DOORS, and deliberately in one change: the caret in the header and
  // the column menu's "Sort and filter…" are two ways to the same thing, and
  // this codebase has now been bitten three times by giving one door a feature
  // the other lacks (import findings, defined names, and this menu itself).
  grid.onFilterMenu = (colId, x, y) => openColumnMenu({ store, grid, colId, x, y })
  // ASSIGNED AT mountPanels, below. The context menu is wired before the panels
  // exist and its "More conditional formatting…" item has to reach them, so the
  // reference is late-bound rather than the wiring re-ordered — moving
  // mountPanels above this would break the chaining of grid.onSelectionChange
  // that the comment at its call site is about.
  let panels: Panels | null = null
  // The record card (recordcard.ts), assigned after mountPanels for the same reason.
  let recordCard: RecordCard | null = null
  // ALL THREE MENUS, in one call. The cell menu, the row gutter's and the
  // column header's are wired inside gridmenu.ts so that the wiring itself is
  // reachable from `scripts/test-dash-menu.ts` — a menu that exists only in a
  // function nobody called is the shape both of the unreachable-feature
  // findings took.
  const menuHooks: MenuHooks = {
    editNote: () => { cellNotes.edit() },
    askForm: (o) => askForm(o),
    notice: (msgs) => showFindings(findingsEl, msgs.map((message) => ({ message }))),
    toast: (m) => toast(m),
    copy: (cut) => doCopy(cut),
    paste: () => { void doPaste() },
    pasteSpecial: (px, py) => openPasteSpecial(px, py),
    split: () => { void textToColumns() },
    condFmt: () => panels?.reveal(t('Conditional formatting')),
    filterMenu: (colId, px, py) => openColumnMenu({ store, grid, colId, x: px, y: py }),
  }
  installGridMenus(store, grid, menuHooks)
  let linesOf: ((l: { sheet: string; axis: 'row' | 'col'; at: number; count: number }) => void) | null = null
  let seatsOf: ((s: { sheet: string; to: (row: number, col: number) => number }) => void) | null = null
  // the filter of a spreadsheet (sheetfilterui.ts), and the menu of a dataset's column by the keyboard
  let clashing = (): boolean => false // (known once there is a session)
  const sheetFilter = installSheetFilter({
    store, grid, clashing: () => clashing(), say: (m, stands) => toast(m, stands), strip: (n) => { if (n) { showFindings(findingsEl, [n]); findingsEl.dataset.of = 'filter' } else if (findingsEl.dataset.of === 'filter') showFindings(findingsEl, []) }, onLines: (f) => { const had = linesOf; linesOf = (l) => { had?.(l); f(l) } }, onSeats: (f) => { seatsOf = f },
    region: (cv, at) => { const b = currentRegion(canvasView(cv), at); return { r0: b.top, c0: b.left, r1: b.bottom, c1: b.right } },
  })
  const filterHere = (): void => {
    const col = grid.isCanvas ? undefined : grid.visibleColumns()[grid.sel.cursor.col], r = app.querySelector('.dg-cell.dg-cursor')?.getBoundingClientRect()
    if (col) openColumnMenu({ store, grid, colId: col.id, x: r ? r.left : 80, y: r ? r.bottom : 80 })
  }
  // What appending a row did to the formulas in it — finding 11. The grid says
  // it because only the grid knows; the strip shows it because that is where
  // every other sentence the document has to make lands, and a toast would be
  // gone before the reader looked up from the row they just typed.
  grid.onNotice = (msgs) => showFindings(findingsEl, msgs.map((message) => ({ message })))

  // F6 / ⇧F6 walk the REGIONS — top bar, formula bar, grid, panel, sheet tabs —
  // Excel's own key for it. Inside the grid Tab means "next cell" (the data-
  // entry run every spreadsheet user's hands know), so the grid needs a way
  // out that is not Tab; F6 is that way, and Tab still walks everything else.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'F6' || e.metaKey || e.ctrlKey || e.altKey) return
    if (document.querySelector('.dx-ask-back, .dx-about-back, [aria-modal="true"]')) return
    e.preventDefault()
    e.stopPropagation()
    focusRegion(app, grid, e.shiftKey ? -1 : 1)
  }, true)   // CAPTURE: the panel's fields stop their keys from bubbling

  // keyboard: the grid owns the key set when nothing else has focus
  document.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
    // THE KEYS A FOCUSED CONTROL NEEDS ARE ITS OWN. This listener used to take
    // every key from every target that was not a text field, so Tab from the
    // page moved the grid's cursor instead of focus — the top bar, the panel
    // and the sheet tabs could not be reached from the keyboard at all
    // (activeElement stayed BODY however many times Tab was pressed), and
    // Enter on a focused button moved the cursor down instead of pressing it.
    // Now: Tab from anywhere outside the grid is the browser's, and on a
    // focused control outside the grid so are Enter, Space and the navigation
    // keys. Everything else still reaches the grid — a letter typed after
    // clicking a toolbar button still lands in the selected cell, and ⌘Z
    // still undoes.
    // A control INSIDE the grid (a column's type chip, its filter button) is a
    // control first: its keys are its own, like any other button's.
    const inGrid = !!t && !!t.closest('.dg-scroll') && !t.closest('button, a[href]')
    const onBody = !t || t === document.body || t === document.documentElement
    if (!inGrid && e.key === 'Tab') return
    if (!inGrid && !onBody && !e.metaKey && !e.ctrlKey && CONTROL_KEYS.has(e.key)) return
    // THE GRID IS HIDDEN UNDER A PIVOT, and a key that reached it would type
    // into a cell nobody can see. Only history passes: ⌘Z after moving a field
    // is the undo of that move, and the grid's key map is the one route to it.
    if ((pivotShown || viewBar.covers()) && !(keyToAction(e)?.kind === 'undo' || keyToAction(e)?.kind === 'redo')) return
    // A bare printable key REPLACES the selected cell — the most-used gesture
    // in a spreadsheet, and the one that makes a grid feel like one. It has to
    // be tried before keyToAction, which returns null for printable keys
    // precisely so that typing can reach here — EXCEPT for the handful the map
    // does claim. ⇧Space means select-the-row in every spreadsheet, and without
    // that `!keyToAction(e)` it typed a space into the cell instead.
    if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.length === 1 && !keyToAction(e)) {
      // Bare Space on a DATASET row expands the record (Airtable's gesture);
      // on a spreadsheet it still types a space, and F2 types one anywhere.
      if (e.key === ' ' && !e.shiftKey && !grid.isCanvas && recordCard?.open()) { e.preventDefault(); return }
      if (grid.typeInto(e.key)) { e.preventDefault(); return }
    }
    // BEFORE `handleKey`, and that ordering is the whole of it: ⌘X clears the
    // selection, so a snapshot taken after the grid has run is a rectangle of
    // blanks. `rememberClip` only reads.
    const clipAct = keyToAction(e)
    if (clipAct && (clipAct.kind === 'copy' || clipAct.kind === 'cut')) {
      rememberClip(clipAct.kind === 'cut')
    }
    if (grid.handleKey(e)) e.preventDefault()
  })
  grid.onRetype = (table, col, x, y) => retype(store, table, col, x, y)
  // Double-clicking a calculated cell, or typing `=` on one: a dataset's, or a table's
  // that is placed on a spreadsheet.
  grid.onEditFormula = (col, table, typed) => { void editFormula(store, table, col, typed) }

  // --- chart: the NUMBERS are derived at render and never stored; the CHOICE
  // of what to chart is document state (`doc.chart`, model.ts `OpenChart`).
  //
  // Both used to live in the two `let`s below and nowhere else, under a comment
  // saying "never stored". Deriving the numbers is right — a chart must never
  // be a stale copy of the sheet. But "these columns, on that sheet, as a pie"
  // is a choice somebody made, and it was lost on reload, on closing the tab,
  // and on saving the file and sending it: the reader opened a workbook with no
  // chart and nothing to say one had ever been drawn.
  //
  // The `let`s stay as the live copy — every redraw path already reads them —
  // and `rememberChart` mirrors each change into the document.
  const chartEl = app.querySelector<HTMLElement>('.dx-chart')!
  const chartBody = app.querySelector<HTMLElement>('.dx-chart-body')!
  const chartTitle = app.querySelector<HTMLElement>('.dx-chart-title')!
  const kindBtn = app.querySelector<HTMLElement>('.dx-chart-kind')!
  let binding: ChartBinding | null = null
  // The sheet the chart is ABOUT. A chart is an argument about one table —
  // `StoryStep` carries `sheet` beside `chart` for exactly this reason — so it
  // is PINNED here and never follows the tab bar. Reading `grid.sheet` instead
  // left the old chart painted beside the new grid on every sheet switch, and
  // the next edit redrew it as an empty axis against columns that had never
  // existed on the sheet in front of the reader.
  let chartSheetId: string | null = null
  let teardown: (() => void) | null = null
  const KINDS: Array<ChartBinding['kind']> = ['bar', 'line', 'pie', 'scatter']

  const chartSheet = (): TableSheet | null => {
    const s = store.doc.sheets.find((x) => x.id === chartSheetId)
    return s && s.kind === 'table' ? liveSheet(store, s) : null
  }

  /**
   * Mirror the live chart choice into `doc.chart`, so it survives the file.
   *
   * THROUGH `setDocProps`, which is the existing doc-level patch and gives an
   * inverse for free — so ⌘Z takes back "I switched it to a pie", which is a
   * change to the document like any other now that it is IN the document.
   *
   * GUARDED AGAINST A NO-OP COMMIT. `drawChart` runs on every `doc` event, so
   * writing unconditionally from there would commit on its own commit forever.
   * Comparing the serialized shape is enough: the binding is four plain fields
   * and an id, and this is the one place the comparison is made.
   */
  const rememberChart = (): void => {
    if (store.readOnly) return
    const want = binding && chartSheetId && !chartEl.hidden
      ? { sheet: chartSheetId, binding }
      : null
    const have = store.doc.chart ?? null
    if (JSON.stringify(want) === JSON.stringify(have)) return
    store.commit(want
      ? { op: 'setDocProps', props: { chart: structuredClone(want) } }
      : { op: 'setDocProps', props: {}, drop: ['chart'] })
  }

  const drawChart = () => {
    if (!binding || chartEl.hidden) return
    teardown?.()
    const sheet = chartSheet()
    // The sheet it was about has been deleted. There is nothing left to be
    // truthful about, so the panel closes rather than keeping the last numbers
    // it happens to be holding on screen.
    if (!sheet) {
      teardown = null; binding = null; chartSheetId = null; chartEl.hidden = true
      // `drawChart` runs INSIDE the `doc` emit, and `rememberChart` commits —
      // re-entering the store from its own event. Deferred by a microtask so
      // the drop is an ordinary commit after this one finishes, which is also
      // what makes it a separate, undoable step rather than a rider on the
      // delete.
      queueMicrotask(rememberChart)
      return
    }
    // THE SHEET ON SCREEN, READ WITHOUT NARROWING. This was `grid.sheet`, and
    // `drawChart` runs on `doc`, on `view` and on every sheet change — so with a
    // chart open, switching to a SPREADSHEET tab threw out of the redraw, and
    // afterwards every keystroke on that sheet threw again. The chart is pinned
    // to its own sheet and only needs the shown one to say so.
    const shown = shownSheet()
    const shownId = shown?.id ?? ''
    // The author's title when there is one — but the sheet is still named when
    // it is not the one on screen, which is a warning and not a caption.
    chartTitle.textContent = binding.title
      ? (shownId && shownId !== sheet.id ? `${sheet.name} · ${binding.title}` : binding.title)
      : chartHeading(sheet, binding, shownId)
    // The 2D chart's controls live in the panel now (chartedit.ts), so the
    // head's button opens them. It used to CYCLE the type, Bar → Line → Pie,
    // which drew a line through Region on the second click.
    kindBtn.textContent = t('Edit')
    kindBtn.title = t('Edit this chart')
    teardown = renderChart(chartBody, sheet, binding,
      // the grid's freshly computed formula columns, so the chart shows the
      // numbers on screen rather than the raw columns underneath them — but
      // only while the grid is showing THIS sheet. `grid.computed` is keyed by
      // column id and belongs to `grid.sheet`; handing it to another sheet's
      // chart charts one sheet's formulas under another's column names.
      // Cells corrected by hand, or with a formula of their own, included.
      seenColumns(sheet),
      {
        // THE VIEW VECTOR — the same one the footer totals read in grid.ts. A
        // sort permutes it and every total is unchanged; a filter shortens it
        // and every total must follow, or the chart draws bars for rows the
        // reader cannot see (measured: £97,050 beside a £69,050 footer).
        rows: store.order[sheet.id] ?? null,
        showing: shown && shown.id !== sheet.id ? { id: shown.id, name: shown.name } : null,
        onAllowLine: store.readOnly ? undefined : () => setBinding({ ...binding!, allowLine: true }),
        onRebind: () => {
          // "Chart this sheet instead" — and the sheet it would rebind to can be
          // a spreadsheet, which has no columns to bind. Same guard, same
          // sentence as the toolbar's tooltip.
          const to = dataset('chart')
          if (!to) return
          const next = defaultBinding(to)
          if (!next) {
            showFindings(findingsEl, [{ message: t('This sheet has no numeric column to chart yet.') }])
            return
          }
          binding = next
          chartSheetId = to.id
          rememberChart()
          drawChart()
        },
      })
  }
  /**
   * THE PANEL FOLLOWS THE DOCUMENT, not only the gestures in this file.
   *
   * `doc.chart` can change without anybody touching the chart controls: ⌘Z, a
   * redo, "Replace from JSON…", a restored version, or a collaborator's op.
   * Measured after the field first landed: closing the chart dropped it
   * correctly and ONE undo put `doc.chart` back — with the panel still shut. The
   * file said there was a chart and the screen said there was not, which is the
   * same two-readouts-disagreeing failure as the footer that ignored the filter,
   * one layer up.
   *
   * `viz` owns the panel when 3D is up, so this stands aside for it rather than
   * fighting it for the same element.
   */
  const syncChartPanel = (): void => {
    if (viz) return
    const want = store.doc.chart
    if (want && !binding) reopenStoredChart()
    else if (!want && binding) {
      teardown?.(); teardown = null
      binding = null; chartSheetId = null; chartEl.hidden = true
      unEditChart()
    } else {
      // THE DOCUMENT CHANGED THE CHART — an undo of a title, a colour, a series.
      // The live copy follows it, or ⌘Z moved the file and left the plot and the
      // editor showing the edit that was just taken back.
      if (want && binding && typeof want.sheet === 'string' && want.binding &&
          JSON.stringify(want) !== JSON.stringify({ sheet: chartSheetId, binding })) {
        binding = structuredClone(want.binding)
        chartSheetId = want.sheet
      }
      drawChart()
    }
  }
  store.on('doc', syncChartPanel)
  // FILTERING AND SORTING ARE VIEW STATE: `store.view()` emits `view` and never
  // `doc` (that is the point — they must not dirty the file). Listening only for
  // `doc` is why the chart ignored a filter completely: nothing redrew it.
  store.on('view', drawChart)
  kindBtn.addEventListener('click', () => {
    if (viz) {
      viz.kind = KINDS3D[(KINDS3D.indexOf(viz.kind) + 1) % KINDS3D.length]
      draw3d()
      return
    }
    if (!binding) return
    editChart(true)
  })

  // --- the chart editor (chartedit.ts), in the properties panel ---------------
  //
  // THE CHART IS AN OBJECT YOU SELECT. Clicking it (or Edit, or making it) hands
  // the panel to its editor; clicking back into the grid hands the panel back to
  // the cell. Slides does the same by element type, and it is why the editor
  // can live in the panel the reader already knows instead of a third pane.
  /** Replace the binding, keep the file and the plot in step. */
  const setBinding = (next: ChartBinding): void => {
    binding = next
    rememberChart()
    drawChart()
    // `rememberChart` commits, and the commit rebuilds the panel; a read-only
    // workbook commits nothing, so the panel is asked directly.
    if (store.readOnly) panels?.refresh()
  }
  /** charts that sit on a spreadsheet (sheetchartui.ts) */
  let sheetCharts!: SheetCharts
  const chartEditor = {
    key: 'chart',
    build: (host: HTMLElement, kit: typeof KIT): void => {
      const sheet = chartSheet()
      if (!binding || !sheet) return
      buildChartEditor({ host, kit, sheet, binding, readOnly: store.readOnly, set: setBinding })
    },
  }
  /** Give the panel to the chart editor — and, asked from a button, open it. */
  const editChart = (reveal = false): void => {
    if (!binding || chartEl.hidden || !panels) return
    panels.setOverride(chartEditor)
    if (reveal) panels.reveal(t('Chart'))
  }
  const unEditChart = (): void => {
    if (panels?.override() === 'chart') panels.setOverride(null)
  }
  // On the plot, not the head's buttons: ✕ closes, and a close must not first
  // pull the panel over to an editor for a chart that is about to go.
  chartBody.addEventListener('pointerdown', () => { if (binding && !viz) editChart() })
  // Back to the grid, back to the cell. CAPTURE, so it lands before the grid's
  // own handlers repaint the selection the panel is about to describe.
  app.querySelector<HTMLElement>('.dx-grid')!.addEventListener('pointerdown', unEditChart, true)
  app.querySelector('.dx-chart-close')!.addEventListener('click', () => {
    chartEl.hidden = true
    // Closing the panel is closing the chart — the document should not keep a
    // chart the reader has just dismissed and would not see on reopening.
    binding = null; chartSheetId = null
    rememberChart()
    unEditChart()
    teardown?.(); teardown = null
    vizDown?.(); vizDown = null; viz = null; vizSheetId = null
  })
  app.querySelector('[data-act="chart"]')!.addEventListener('click', () => {
    if (shownKind() === 'canvas') { sheetCharts.insert(); return }
    const sheet = dataset('chart')
    if (!sheet) return
    vizDown?.(); vizDown = null; viz = null; vizSheetId = null
    // THE SELECTION, as the tooltip has always said ("Chart the selected
    // columns"): its measures are the series, its first text column the
    // categories. A selection with nothing numeric in it falls back to the
    // sheet's own default rather than an empty axis.
    const vis = grid.visibleColumns()
    const at = new Set<number>()
    for (const r of grid.sel.ranges()) {
      const box = normalize(r)
      for (let c = box.left; c <= box.right; c++) at.add(c)
    }
    const picked = [...at].sort((a, b) => a - b).map((i) => vis[i]?.id).filter((id): id is string => !!id)
    binding = bindingFromSelection(sheet, picked)
    chartSheetId = sheet.id
    if (!binding) { showFindings(findingsEl, [{ message: t('This sheet has no numeric column to chart yet.') }]); return }
    chartEl.hidden = false
    rememberChart()
    drawChart()
    editChart()
  })
  /**
   * REOPEN THE CHART THE FILE WAS SAVED WITH.
   *
   * Everything it needs is validated here rather than trusted, because the
   * field is additive and the workbook may have been round-tripped through a
   * build that has never heard of it: the sheet can have been deleted, or
   * turned into a spreadsheet, and the columns can have been removed or
   * renamed. Any of those and the panel simply does not open — an empty axis
   * against columns that no longer exist is the failure `chartHeading` and
   * `drawChart` were already written to avoid, arriving one step earlier.
   *
   * It does NOT call `rememberChart`: reopening is not a change, and committing
   * one would dirty a file the reader has only looked at.
   */
  const reopenStoredChart = (): void => {
    const stored = store.doc.chart
    if (!stored || typeof stored.sheet !== 'string' || !stored.binding) return
    const sheet = store.doc.sheets.find((x) => x.id === stored.sheet)
    if (!sheet || sheet.kind !== 'table') return
    const b = stored.binding
    if (!KINDS.includes(b.kind) || typeof b.x !== 'string' || !Array.isArray(b.series)) return
    if (missingColumns(sheet, b).length) return
    binding = { ...b, series: [...b.series] }
    chartSheetId = sheet.id
    chartEl.hidden = false
    drawChart()
  }
  reopenStoredChart()

  app.querySelector('[data-act="formula"]')!.addEventListener('click', () => {
    // THE SHEET IS CAPTURED HERE, not read again when the dialog closes. The
    // form is modal but the document is not frozen behind it: a remote op or a
    // restore can land while it is open, and re-reading afterwards would add
    // the column to whatever sheet is showing THEN rather than the one the
    // dialog named.
    const sheet = dataset('formula')
    if (sheet) void addFormula(store, sheet)
  })

  // --- 3D: the same panel, a different renderer. Geometry is derived from the
  // columns exactly as the 2D chart's series are, so nothing is stored.
  let viz: Viz3dBinding | null = null
  let vizDown: (() => void) | null = null
  // PINNED TO ITS OWN SHEET, exactly as the 2D chart is and for the same two
  // reasons. `draw3d` runs on `doc`, so reading `grid.sheet` threw the moment a
  // spreadsheet tab was open with a plot up — and before that it silently
  // rebuilt one sheet's geometry from another sheet's columns on every switch.
  let vizSheetId: string | null = null
  const KINDS3D: Viz3dKind[] = ['scatter', 'surface', 'bars', 'globe']
  const vizSheet = (): TableSheet | null => {
    const s = store.doc.sheets.find((x) => x.id === vizSheetId)
    return s && s.kind === 'table' ? s : null
  }
  const draw3d = () => {
    if (!viz || chartEl.hidden) return
    vizDown?.(); teardown?.(); teardown = null
    const sheet = vizSheet()
    // The sheet it was about has gone. Nothing left to be truthful about, so
    // the panel closes rather than holding the last geometry it happened to
    // build — the rule `drawChart` already follows.
    if (!sheet) { vizDown = null; viz = null; vizSheetId = null; chartEl.hidden = true; return }
    const shownId = grid.showingId()
    chartTitle.textContent = `${t(VIZ_TITLE[viz.kind])} · ` +
      [viz.x, viz.y, viz.z, viz.lat, viz.lon].filter(Boolean)
        .map((id) => sheet.columns.find((c) => c.id === id)?.name ?? id).join(' / ') +
      // WHOSE numbers these are, whenever they are not the sheet on screen.
      (sheet.id === shownId ? '' : ` · ${sheet.name}`)
    kindBtn.textContent = t(VIZ_KIND_LABEL[viz.kind])
    const scene = buildScene(sheet, viz, seenColumns(sheet),
      // THE VIEW VECTOR — the same one the footer totals and the 2D chart read.
      // Its absence is why this plot ignored the filter completely.
      store.order[sheet.id] ?? null)
    vizDown = mountViz3d(chartBody, scene)
  }
  store.on('doc', () => { if (viz) draw3d() })
  // FILTERING AND SORTING ARE VIEW STATE: `store.view()` emits `view` and never
  // `doc`, because they must not dirty the file. `drawChart` has been on both
  // since that was found; `draw3d` was on `doc` alone, so a filter changed the
  // grid, the status bar, the footer and the 2D chart, and left the 3D plot
  // showing every row — beside three readouts that had already corrected
  // themselves. Same subscription, same reason, ten lines further down.
  store.on('view', () => { if (viz) draw3d() })
  app.querySelector('[data-act="viz3d"]')!.addEventListener('click', () => {
    const sheet = dataset('viz3d')
    if (!sheet) return
    unEditChart()
    viz = defaultViz3d(sheet)
    if (!viz) {
      showFindings(findingsEl, [{ message: t('This sheet needs at least three numeric columns, or a latitude and longitude, to plot in 3D.') }])
      return
    }
    vizSheetId = sheet.id
    binding = null
    chartEl.hidden = false
    draw3d()
  })

  // Sheets on the left, properties on the right — the suite's shared chrome.
  // AFTER grid.onSelectionChange is set: mountPanels CHAINS that callback
  // rather than replacing it, so the formula bar and status bar keep working.
  // The pivot's door into the tab strip. LATE-BOUND: the open/close verbs are
  // declared further down, beside the pivot view they drive, and nothing calls
  // these until a tab is clicked.
  const views: SheetViews = {
    showing: () => pivotShown,
    canOpen: (s) => isPivotSheet(s),
    open: (s) => openPivot(s.id),
    close: () => closePivot(),
  }
  panels = mountPanels({ store, grid, body: app.querySelector<HTMLElement>('.dx-body')!, views })


  // Comments. AFTER mountPanels, which chains grid.onSheetChange.
  const comments = mountComments({ store, grid, el: app.querySelector<HTMLElement>('.dx-grid')! })
  recordCard = mountRecordCard({ store, grid, panels, kit: KIT, gridEl: app.querySelector<HTMLElement>('.dx-grid')! })
  // ⌘1 (Format Cells) and ⇧F2 (comment): Excel's keys for two things the grid
  // does not own. The panel's Cell section holds the number format and the look.
  grid.onFormatCells = () => panels?.reveal(t('Cell'))
  const keyed = keyCommands(store, grid, menuHooks, intlLocale)
  store.seen = keyed.seen
  grid.onCommand = (a) => {
    if (a.kind === 'numberFormat') keyed.format(a.digit)
    else if (a.kind === 'outline') keyed.outline()
    else if (a.kind === 'hideRows') keyed.hideRows(a.show)
    else if (a.kind === 'repeat') keyed.repeat()
    else if (a.kind === 'newRandom') keyed.newRandom()
    else if (a.kind === 'insertFunction') void insertFunction(store, grid)
  }
  const cellNotes = mountNotes(store, grid, app.querySelector<HTMLElement>('.dx-grid')!)
  grid.onComment = () => remark()
  /** a dataset has threads, a spreadsheet notes */
  const remark = (): void => { if (!grid.canvas) comments.commentOnSelection(); else if (!cellNotes.edit()) toast(t('A heading or a total of a table has no note. Its rows can have one.')) }

  // A SHEET SWITCH IS NEITHER A `doc` NOR A `view` EVENT — `Grid.setSheet` just
  // repaints and calls this hook — so the chart heard nothing about one and kept
  // painting the sheet you had left. It stays pinned to its own sheet; it simply
  // has to redraw to say which sheet that is, and to offer to follow.
  // CHAINED, never assigned: mountPanels and mountComments are already on this
  // hook, and replacing it silently unhooks the sheet list and the comment
  // markers. (Registered last, so it runs after both.)
  // --- pivot. A pivot is a DOCUMENT, not a view: "revenue by region by
  // quarter" is an argument about what the data means, somebody built it, and
  // "look at the pivot on sheet 3" has to name something that exists in the
  // file. The sheet stores the SPEC and never the numbers.
  //
  // IT OPENS LIKE A SHEET. Its tab shows it where the grid was, and the
  // properties panel becomes its field editor (pivotfields.ts) — Excel's
  // PivotTable Fields pane, in the place dash's panel already is. Which pivot is
  // up is VIEW state, exactly as which tab is up is: nothing about opening one
  // is written to the file.
  const pivotEl = app.querySelector<HTMLElement>('.dx-pivotview')!
  const pivotBody = app.querySelector<HTMLElement>('.dx-pivotview-body')!
  const gridEl = app.querySelector<HTMLElement>('.dx-grid')!
  let pivotDown: (() => void) | null = null
  const pivotSheet = (): PivotSheet | null => {
    const s = store.doc.sheets.find((x) => x.id === pivotShown)
    return s && isPivotSheet(s) ? s : null
  }
  /** The cells of a spreadsheet as a dataset, for a pivot that is made from them; read again when something in the workbook has changed. */
  let cellsRead: { key: string; doc: DashDoc; rev: number; v: CellSource | null } | null = null
  /** `kept`: as they were read last will do */
  const readCells = (spec: PivotSpec, kept = false): CellSource | null => {
    const c = pivotCells(spec), s = store.doc.sheets.find((x) => x.id === spec.from)
    if (!c || s?.kind !== 'canvas') return null
    const key = JSON.stringify([spec.from, c]), rev = editionOf(store.doc)
    if (kept && cellsRead?.key === key && cellsRead.doc === store.doc) return cellsRead.v
    if (cellsRead?.key !== key || cellsRead.rev !== rev || cellsRead.doc !== store.doc || !rev) cellsRead = { key, doc: store.doc, rev, v: cellSource(s, c, calculated(store.doc).get(s.id)?.values, placedList(store.doc, s.id).map((j) => ({ name: j.table.name, ...j.rect }))) }
    return cellsRead.v
  }
  const pivotSource = (spec: PivotSpec): TableSheet | null => {
    if (pivotCells(spec)) return readCells(spec)?.sheet ?? null
    const s = store.doc.sheets.find((x) => x.id === spec.from)
    return s && s.kind === 'table' ? liveSheet(store, s) : null
  }
  let pivotDue: ReturnType<typeof setTimeout> | undefined, pivotSaid = '', pivotTook = 0
  const drawPivot = (): void => { const from = performance.now(), ps = pivotSheet(); pivotSaid = ps ? JSON.stringify([ps.id, ps.name, ps.pivot]) : ''; drawPivotNow(); pivotTook = performance.now() - from }
  const drawPivotNow = (): void => {
    const ps = pivotSheet()
    if (!ps) return
    const spec = readPivotSpec(ps)!
    const src = pivotSource(spec), cells = pivotCells(spec), there = cells && store.doc.sheets.some((x) => x.id === spec.from && x.kind === 'canvas')
    pivotDown?.(); pivotDown = null
    app.querySelector<HTMLElement>('.dx-pivotview-title')!.textContent = ps.name
    const srcEl = app.querySelector<HTMLElement>('.dx-pivotview-src')!
    if (!src) {
      srcEl.textContent = ''
      pivotBody.textContent = ''
      const p = document.createElement('p')
      p.className = 'dxp-empty'
      p.textContent = there ? t('The cells this pivot summarised are not there any more.') : t('The sheet this pivot summarised is not in the workbook any more.')
      pivotBody.append(p)
      return
    }
    srcEl.textContent = t('from {sheet}', { sheet: cells ? `${src.name}!${cells.ref}` : src.name })
    const computed = cells ? undefined : seenColumns(src)
    const res = runPivot(src, spec, { computed, asCells: !!cells, ...(cells ? { nameOf: lostName(spec) } : {}) }), read = cells ? readCells(spec) : null, errors = cells ? errorsIn(src, spec, res.source.rows) : null
    pivotDown = mountPivot(pivotBody, res, { sheet: src, computed, ...(read ? { asCells: true, rowOf: (r: number) => read.rows[r], formats: read.formats, said: [...read.said, ...(errors ? [errors] : [])] } : {}) })
  }
  const pivotFields = {
    key: 'pivot',
    build: (host: HTMLElement, kit: typeof KIT): void => {
      const ps = pivotSheet()
      if (!ps) return
      const spec = readPivotSpec(ps)!, cells = pivotCells(spec), src = cells ? readCells(spec, true)?.sheet ?? null : pivotSource(spec), there = store.doc.sheets.some((x) => x.id === spec.from && x.kind === 'canvas')
      // (one field of the sheet: what somebody else does to its name or its place at the same moment stays)
      const write = (next: PivotSpec): void => { const cur = pivotSheet(); if (cur && !store.readOnly) store.commit({ op: 'setSheetProps', sheet: cur.id, props: { pivot: next } } as never) }
      buildPivotFields({
        host, kit, sheet: ps, source: src,
        computed: src && !cells ? seenColumns(src) : undefined,
        readOnly: store.readOnly,
        ...(cells ? { lost: lostName(spec) } : {}),
        ...(cells && there ? { cells: {
          ref: cells.ref, head: cells.head !== false, setRef: (text) => {
            // (`Sheet!A1:D9`, as the title above the pivot has it: another spreadsheet too)
            const bang = text.lastIndexOf('!'), named = bang > 0 ? text.slice(0, bang).trim().replace(/^'(.*)'$/, '$1').replace(/''/g, "'").toLowerCase() : '', on = named ? store.doc.sheets.find((x) => x.kind === 'canvas' && x.name.toLowerCase() === named)?.id : spec.from
            const ref = on === undefined ? null : rangeText(text.slice(bang + 1))
            if (!ref || on === undefined || ref.includes(',')) return t('That is no range. Write it like A1:D90, or A:D for whole columns.')
            if (ref !== cells.ref || on !== spec.from) write(repointed(spec, on, ref, readCells))
            return null
          },
          setHead: (on) => { const { head: _, ...rest } = spec.cells as { head?: unknown }; write({ ...spec, cells: on ? rest : { ...rest, head: false } }) },
        } } : {}),
        // ONE PATCH PER EDIT, so a press of undo takes back exactly the field
        // that moved. `setSheet` replaces the sheet whole; its inverse is the
        // sheet as it was.
        commit: (spec) => {
          const cur = pivotSheet()
          if (!cur || store.readOnly) return
          if (cells) { if (src) write(pinned(spec, src)); return }
          store.commit({ op: 'setSheet', id: cur.id, sheet: { ...cur, pivot: spec } as never })
        },
      })
    },
  }
  const openPivot = (id: string): boolean => {
    const s = store.doc.sheets.find((x) => x.id === id)
    if (!s || !isPivotSheet(s)) return false
    pivotShown = id
    gridEl.hidden = true
    dashEl.hidden = true
    pivotEl.hidden = false
    drawPivot()
    panels?.setOverride(pivotFields)
    gateActions(true)
    syncBridge()
    views.onChange?.()
    return true
  }
  const closePivot = (): void => {
    if (!pivotShown) return
    pivotShown = null
    pivotDown?.(); pivotDown = null
    pivotEl.hidden = true
    gridEl.hidden = false
    if (panels?.override() === 'pivot') panels.setOverride(null)
    gateActions(true)
    syncBridge()
    views.onChange?.()
  }
  // THE DOCUMENT CAN TAKE THE PIVOT AWAY: a delete, an undo of the Pivot button
  // that made it, a collaborator, About's restore. The view closes rather than
  // keeping the last numbers it drew on screen.
  store.on('doc', () => {
    if (!pivotShown) return
    const ps = pivotSheet()
    if (!ps) { closePivot(); return }
    // an edit of the cells that it is made from: once for all that come together (another pivot at once: what somebody does here is seen)
    const said = JSON.stringify([ps.id, ps.name, ps.pivot])
    if (!pivotCells(readPivotSpec(ps)!) || said !== pivotSaid) { drawPivot(); return }
    // (…and no later than that, however many come. The panel lists the values too)
    pivotDue ??= setTimeout(() => { pivotDue = undefined; const p = pivotSheet(); if (p && pivotCells(readPivotSpec(p)!)) { drawPivot(); panels?.refresh() } }, Math.min(1500, 100 + 2 * pivotTook))
  })
  store.on('view', () => { if (pivotShown) drawPivot() })

  // REGISTERED AFTER ALL THREE PANELS EXIST, and that is not tidiness: this
  // closure calls `drawPivot`, a `const` declared above, and a sheet switch
  // arriving between the two would be a temporal-dead-zone ReferenceError out of
  // boot — the same class of landmine `esc()` carries a paragraph about at the
  // foot of this file.
  const chartAfterSheetChange = grid.onSheetChange
  // ALL THREE PANELS, not just the 2D chart. Each early-returns unless it is
  // the one on screen, and each has something to correct on a switch: the chart
  // says whose sheet it is about, the 3D title now does too, and the pivot picks
  // between the grid's computed map and its own recalculation depending on
  // whether its source is still the sheet in front of the reader. Left off this
  // hook they corrected themselves only at the next keystroke.
  grid.onSheetChange = (id) => {
    chartAfterSheetChange?.(id)
    // The grid moved to a sheet, so the grid is what is on screen now.
    closePivot()
    drawChart(); draw3d()
    gateActions()
  }
  // AND ON `doc`, because a sheet switch is not the only way the kind under the
  // toolbar changes: About's restore, drop-open, recovery and a remote op all
  // replace the sheet list while the reader stands still. Cached on the kind, so
  // the common case — a keystroke in a cell — costs one string comparison.
  store.on('doc', () => gateActions())
  gateActions(true)

  // Saved views of a table: the chip bar, grid views, kanban and calendar.
  // AFTER `grid.onViewChange` is set above and after the pivot wiring: it
  // chains both hooks rather than replacing them.
  const viewBar = mountViewBar({
    store, grid,
    bar: app.querySelector<HTMLElement>('.dx-viewbar')!,
    gridEl: app.querySelector<HTMLElement>('.dx-grid')!,
  })
  // The bridge follows the same two events for the same reason, plus one of its
  // own: the computed map it reads is only true of the document that produced
  // it, so an edit anywhere invalidates it. Dropping the cache rather than
  // recomputing keeps a keystroke costing nothing — the next selection change
  // rebuilds it, and until then the label is not on screen to be wrong.
  store.on('doc', () => { cvValues = null; syncBridge() })
  syncBridge()


  app.querySelector('[data-act="sql"]')!.addEventListener('click', () => {
    openSqlPanel({
      store,
      current: () => { const s = shownSheet(); return s && s.kind === 'table' ? s : null },
      open: (id) => grid.setSheet(id),
    })
  })

  // Data ▸ Remove duplicates… / Trim whitespace — every decision in dedupe.ts.
  const dedupeHost = {
    store, grid, canvasView,
    say: (m: string[]) => showFindings(findingsEl, m.map((message) => ({ message }))),
  }
  app.querySelector('[data-act="dedupe"]')!.addEventListener('click', () => openRemoveDuplicates(dedupeHost))
  app.querySelector('[data-act="trim"]')!.addEventListener('click', () => trimSelection(dedupeHost))

  app.querySelector('[data-act="import-xlsx"]')!.addEventListener('click', () => {
    void pickXlsx(store, findingsEl, grid)
  })
  app.querySelector('[data-act="export-xlsx"]')!.addEventListener('click', () => {
    // WORKBOOK-SCOPED: it writes every dataset in the file, so the sheet on
    // screen cannot make it unavailable. All it takes from the grid is the
    // computed map, and only when the sheet on screen is the one that map
    // belongs to — it used to reach for `grid.sheet.id` unconditionally and
    // reject the whole export with an unhandled rejection on a spreadsheet tab.
    const shown = shownSheet()
    void saveXlsx(store, findingsEl, shown && shown.kind === 'table'
      ? { id: shown.id, computed: grid.computed as Map<string, unknown[]> }
      : null)
  })

  app.querySelector('[data-act="pivot"]')!.addEventListener('click', () => {
    const cv = shownSheet(), cur = grid.sel.cursor
    // on a spreadsheet: the table that the cell is in, or else the cells themselves
    const own = cv?.kind === 'canvas' ? placedList(store.doc, cv.id).find((j) => placedHit([j], cur.row, cur.col))?.table : undefined
    const from = cv?.kind === 'canvas' ? own ?? cv : dataset('pivot')
    if (!from) return
    let spec = from.kind === 'table' ? defaultPivot(from) : null, over = ''
    if (from.kind === 'canvas') {
      const spilt = calculated(store.doc).get(from.id), more = Object.fromEntries([...spilt?.spills?.keys() ?? []].map((k) => { const [c, r] = k.split(',').map(Number); return [canvasKey(r, c), { v: spilt!.values.get(k) } as CanvasSheet['cells'][string]] }).filter(([k]) => !from.cells[k as string]))
      // (what a formula fills is there too)
      const v = canvasView({ ...from, cells: { ...more, ...from.cells } }), all = grid.wholeRanges(), sel = all[all.length - 1], whole = sel.top === 0 && sel.bottom === CANVAS_MAX_ROWS - 1, one1 = mergesOf(from).some((m) => m.r0 === sel.top && m.r1 === sel.bottom && m.c0 === sel.left && m.c1 === sel.right), box = whole ? sel : one1 ? currentRegion(v, { row: sel.top, col: sel.left }) : sel.top === sel.bottom && sel.left === sel.right ? currentRegion(v, { row: sel.top, col: sel.left }) : sel, filled = trimBox(v, whole ? { ...box, bottom: grid.usedRows() } : box), one = filled && whole ? { ...filled, top: 0 } : filled
      if (one) {
        // (one cell was picked: a title above the headings is none of them, and that it is left out is said)
        if (!whole && sel.top === sel.bottom && sel.left === sel.right) { const at = headingRow(one, (r, c) => { const x = v.cells[canvasKey(r, c)]; return x?.f !== undefined ? spilt?.values.get(`${c},${r}`) : x?.v }); if (at > one.top) { over = `${one.top + 1}${at - one.top > 1 ? `–${at}` : ''}`; one.top = at } }
        // as in Excel the first row has the headings; but a number or a day there says that it has none
        const head = detectHeader(v, { ...one, bottom: Math.min(one.bottom, one.top + 200) }).header || Array.from({ length: one.right - one.left + 1 }, (_, i) => from.cells[canvasKey(one.top, one.left + i)]?.v).every((x) => x === undefined || x === null || (typeof x === 'string' && !readTemporal(x)) || (typeof x === 'number' && Number.isInteger(x) && x >= 1900 && x <= 2100))
        const ref = pivotRef(whole ? { ...one, bottom: box.bottom } : one), src = readCells({ from: from.id, rows: [], cols: [], values: [], cells: { ref, cols: {}, ...(head ? {} : { head: false }) } })
        spec = src && firstPivot(src, ref, head)
      }
    }
    if (!spec) {
      showFindings(findingsEl, [{ message:
        from.kind === 'canvas' ? t('There is nothing in these cells to summarise. Select a list with a row of headings, or one cell in it.') : t('This sheet needs a category column and a numeric column to pivot.') } as never])
      return
    }
    // A PATCH, not replaceDoc: creating a pivot used to clear the undo stack,
    // so every edit you could previously take back vanished the moment you
    // asked for a summary of them.
    // Placed RIGHT AFTER its source, where a reader looks for it, rather than
    // at the far end of the strip.
    const id = `pivot-${Math.floor(Date.now() % 1e8).toString(36)}`
    const at = store.doc.sheets.findIndex((s) => s.id === from.id) + 1
    store.commit({
      op: 'setSheet', id, at,
      sheet: newPivotSheet(id, mintSheetName(store.doc, `${from.name} — ${t('pivot')}`), spec),
    } as never)
    openPivot(id)
    if (over) showFindings(findingsEl, [{ message: t('Not in the pivot, being above the headings: row {rows}.', { rows: over }) } as never])
  })

  // --- the dashboard. The LAYOUT is document data (doc.views); the SELECTION
  // is viewer state and goes through store.view(), so a cross-filter click
  // never dirties the file.
  const dashEl = app.querySelector<HTMLElement>('.dx-dash')!
  const dash = new Dashboard({ el: dashEl, store })
  // for each tile's own sheet: the shown sheet's columns once went to every tile, and
  // two sheets can have a column of the same id
  dash.computed = seenColumns
  app.querySelector('[data-act="dashboard"]')!.addEventListener('click', () => {
    const show = dashEl.hidden
    // The dashboard takes the centre, so a pivot that had it gives it back.
    if (show) closePivot()
    dashEl.hidden = !show
    app.querySelector<HTMLElement>('.dx-grid')!.hidden = show
    if (show) dash.render()
  })

  // The hook: a workbook that presents itself. A step is a saved VIEW — filter,
  // sort, chart binding, camera, caption — and stepping between them morphs the
  // chart from the model, because both frames are already in the file.
  // A CAPTURE-PHASE GUARD IN FRONT OF story.ts's OWN LISTENER, because this is
  // the one action whose click handler is not in this file. The disabled button
  // stops a reader, and `stopImmediatePropagation` stops everything else: a
  // dispatched click, an automated one, a listener that runs before the bar has
  // been re-gated. Capture always beats bubble, so mount order does not matter.
  const storyBtn = app.querySelector<HTMLElement>('[data-act="story"]')!
  storyBtn.addEventListener('click', (e) => {
    if (!dataset('story')) e.stopImmediatePropagation()
  }, true)
  installStory({
    store,
    button: storyBtn,
    // `showingId()`, not `grid.sheet.id`. The Story button is disabled on a
    // sheet a step cannot describe, but these are read by the panel while it is
    // OPEN — and the reader can change tabs underneath it, which is a sheet
    // switch mid-gesture and used to throw out of Capture.
    sheetId: () => grid.showingId(),
    filters: () => grid.filters,
    sorts: () => grid.sorts,
    // A step pairs ONE sheet with ONE chart, so it may only capture the chart
    // when the chart is about the sheet being captured. The chart is pinned and
    // the story captures `grid.sheet`, so without this a step could store a
    // Pipeline chart against Sheet 2 and play back a pairing nobody ever saw.
    chart: () => (chartSheetId === grid.showingId() ? binding : null),
    viz: () => viz,
    computed: (id) => { const s = store.doc.sheets.find((x) => x.id === id); return s?.kind === 'table' ? seenColumns(liveSheet(store, s as TableSheet) as TableSheet) : undefined },
  })

  // ESCAPE CLOSES THE STORY PANEL (review 4.8), as it closes every other
  // dismissable surface in dash. One Escape closes ONE thing: anything that
  // already claimed this key (a menu, a dialog, Find, a cell editor, the grid's
  // copy marks) prevented or stopped it, and a dropdown still open is
  // shutMenus' to close. Registered before shutMenus' listener for that check.
  // NOT THE PIVOT: 4.8 was also about the Pivot side panel, which is gone — a
  // pivot is a sheet with a tab, and as in Excel you leave a sheet by its tab,
  // never with Escape.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
    if (document.querySelector('.dx-dd.open, .dx-pop, .dx-ask-back, .dx-tab-menu, .ds-overlay')) return
    const tgt = e.target as HTMLElement | null
    const inStory = !!tgt?.closest?.('.ds-editor')
    // a field elsewhere (the formula bar, a panel input) keeps its own Escape
    if (!inStory && tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT' || tgt.isContentEditable)) return
    if (closeStoryEditor()) { e.preventDefault(); if (inStory) grid.focusGrid() }
  })

  const notes: Notice[] = []
  if (frozen && frozen !== 'shared') {
    notes.push({
      message: frozen === 'version'
        ? t('This workbook was written by a newer version of dash. It is open read-only so nothing is lost.')
        : t('This workbook declares rules this build does not know. It is open read-only so nothing is lost.'),
    })
  }
  if (blankAdded) notes.push({ message: t('This workbook had no sheet dash can show, so a blank one was added. Everything else in it is kept.') })
  // A damaged value is left out by itself (sound.ts), and said: it was somebody's, and it is not in the file that is saved from here.
  const damaged = (): Notice[] => {
    const l = leftOut(store.doc) ?? [], args = { n: l.length, what: l.slice(0, 12).map((r) => `${r.at} = “${r.was}”`).join(', ') + (l.length > 12 ? ' …' : '') }
    if (frozen === 'shared' && !l.length) return [{ message: t('This shared workbook is not written the way dash writes one. It is open read-only and is not live, so that nothing in the file is lost, not even edits that were not sent yet. Go on in a colleague’s copy or in an earlier version of the file.') }]
    if (frozen === 'shared') return [{ message: t('This shared workbook has damaged values ({n}): {what}. It is open read-only and is not live, so that nothing in the file is lost, not even edits that were not sent yet. Go on in a colleague’s copy or in an earlier version of the file.', args) }]
    if (!l.length && leftOut(store.doc)) return [{ message: t('Something in this file was put right when it was opened, such as an id that two things had. It is not saved by itself: Save asks first.') }]
    return l.length ? [{ message: t('Damaged values of this file were left out ({n}): {what}. Everything else is here. Keep the file as it is if you want to have them looked at.', args) }] : []
  }
  notes.push(...damaged())
  // …and of a workbook that takes its place: a dropped file, a version, a backup, JSON
  let whose = store.doc.sheets
  store.on('doc', () => {
    if (store.doc.sheets === whose) return
    whose = store.doc.sheets
    // (never taken back here: the same file, with sound JSON or an older version put into the window, still has the damage. Another
    // file does that, dropopen.ts and `saveFresh`, or the person who says "write over it")
    if (leftOut(store.doc)) savingFor(store).ask = true
    const n = damaged()
    if (n.length) showFindings(findingsEl, n)
  })
  const repaired = repairs.filter((r) => r.what !== 'damaged').length
  if (repaired) {
    notes.push({ message: t('{n} duplicate or missing id(s) were repaired so references resolve.').replace('{n}', String(repaired)) })
  }
  showFindings(findingsEl, notes)

  // --- dirty + autosave
  let dirty = false
  let timer: number | undefined
  /** edited since the last crash backup */
  let backupDue = false
  const markDirty = () => {
    dirty = true
    backupDue = true
    dirtyEl.hidden = false
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      backupDue = false
      // NEVER write an encrypted workbook's plaintext to IndexedDB. The kernel
      // states the rule in its own header and enforces it in neither place, so
      // every app has to remember — and the second one did not.
      // Nor a copy of a workbook that is only shown: nobody is offered it, and of a file that is shown
      // because something in it could not be read it would be a copy without that.
      const at = filesSeen()
      if (!isBodySealed() && !store.readOnly) {
        // THE RETURN VALUE IS THE POINT, and it was being thrown away.
        //
        // `putRecovery` resolves FALSE rather than throwing when there is no
        // usable IndexedDB — Safari in private browsing, and some file://
        // contexts, which on iOS is exactly where a workbook someone was sent
        // tends to be opened. The kernel says so in its own header, in as many
        // words: "Claiming a backstop that isn't there would be worse than
        // saying nothing." dash claimed it anyway.
        //
        // Told ONCE per session, and only on the way down. A banner on every
        // debounced edit would be noise, and the fact does not change during a
        // session — but somebody editing for an hour on the assumption that a
        // crash costs them nothing deserves to know it costs them everything.
        copied = keepCopy().then((stored) => {
          // A REFUSED copy (too large for the per-document store) is a different
          // fact from a browser with no storage, and has its own message — see
          // onRecoveryOff below. Saying "this browser will not keep a backup"
          // there would blame the wrong thing and advise the wrong fix.
          // No room for it is another fact again (noticeRecovery below).
          if (stored || at !== filesSeen() || warnedNoBackstop || recoveryOff(store.doc.docId) || recoveryFault(store.doc.docId) !== 'unavailable') return
          warnedNoBackstop = true
          toast(t('This browser will not keep a local backup of your work. Save the file yourself to keep changes.'))
        })
        // the timeline the About dialog restores from — throttled inside, and
        // it refuses an encrypted workbook for the same reason putRecovery does
        void rememberVersion(store.doc)
      }
      // …AND THE FILE ITSELF. Deliberately outside the `isBodySealed`
      // guard above: that guard is about writing PLAINTEXT into IndexedDB,
      // and this writes the workbook's own file through the encryption-aware
      // `serializeAuto`. See writeback.ts's header — two channels, two rules.
      void Promise.all([copied, runWriteBack()]).then(() => { if (at === filesSeen()) sayNoCopy() }, () => {})
    }, 2500)
  }
  let warnedNoBackstop = false
  let copied: Promise<void> | undefined
  /** the copy of an earlier visit is being read: no new one is written over it before it is offered */
  let opening: Promise<unknown> = Promise.resolve()
  /** A crash backup of the workbook as it is. True as well where none is due (an old one still waits for an answer). */
  const keepCopy = async (): Promise<boolean> => {
    const at = filesSeen(), { docId } = store.doc
    await opening
    // (another workbook has the window by now, or a password was set)
    const off = (): boolean => at !== filesSeen() || store.doc.docId !== docId || isBodySealed()
    return off() || await keepUnanswered(docId, sync.edited) || off() || putRecovery(backupCopy(store.doc, sync.versions))
  }
  // This browser has no room for a recovery copy. Said once, when the file was written or was
  // not, as that decides the words; it goes when a copy is kept.
  let noCopy: 'too-large' | 'no-room' | null = null, noCopyOf = '', noCopyBar: HTMLElement | undefined
  noticeRecovery({
    docId: () => store.doc.docId,
    show: (kind) => { noCopy = kind; noCopyOf = store.doc.docId },
    hide: () => { noCopy = null; noCopyBar?.remove(); noCopyBar = undefined },
  })
  // Not said of the next workbook in this window. (Another file of the SAME one has no copy either, which the
  // kernel says once: the next automatic save finds the words for it.)
  onOtherFile(() => { noCopyBar?.remove(); noCopyBar = undefined; if (store.doc.docId !== noCopyOf) noCopy = null })
  /** Are the changes in the open file? Only where it is this workbook's own, and is written: not one that was
   *  changed when it was read, that came from a template or was dropped without leave to write, or that is only shown. */
  const inTheFile = (): boolean => hasFileHandle() && !dirty && !saving.ask && saving.fresh === undefined && !saving.superseded && !store.readOnly
  /** After every automatic save: whether the file has the changes can become true, or stop being so. */
  function sayNoCopy(): void {
    const kind = noCopy, saved = inTheFile()
    if (!kind || isBodySealed()) { noCopyBar?.remove(); return }
    const text = kind === 'too-large'
      ? saved ? t('This document is too large for a recovery copy in this browser. Only that copy is missing: your changes are saved in the file.') : t('This document is too large for a recovery copy in this browser. Save the file to keep your changes.')
      : saved ? t('There is no room for a recovery copy on this device. Only that copy is missing: your changes are saved in the file.') : t('There is no room for a recovery copy on this device. Save the file to keep your changes.')
    const msg = noCopyBar?.querySelector('.dxr-msg')
    if (!msg) noCopyBar = quietBar(text)
    else if (msg.textContent !== text) msg.textContent = text // (a screen reader would say it again)
  }
  // CRASH RECOVERY OFF, said once per workbook (maintainer wording 2026-10-15,
  // slides' string with "workbook"). The kernel fires this when the
  // per-document store refuses the recovery copy; from then on there is no
  // backstop, and the author should hear it rather than assume one.
  onRecoveryOff(recoveryOffNotice(store, toast))

  // --- write-back to the real file
  //
  // The single biggest data-loss risk dash shipped with: the IndexedDB
  // snapshot above was the ONLY thing catching an hour of typing, and it is
  // invisible, uncopyable and cleared by browsers on their own schedule.
  //
  // It rides the SAME debounce as the snapshot rather than owning a timer.
  // Two timers over one stream of edits means two serializations of a workbook
  // that can be tens of MB, and they would race for the one file handle.
  //
  // NO `stamp` DEP: the sync state goes in at `saveRevision` (saving.ts), which
  // ⌘S, the Save menu, an in-place update and this all pass, so an automatic
  // save writes exactly what a manual one does.
  const writeBack = new FileWriteBack()
  const saving = savingFor(store)
  // What every write that reached the open file owes the screen. `clean` is
  // called only when the bytes written are the revision on screen — see
  // saving.ts; clearing on resolve is the race this replaced.
  let exampleGone = (): void => {}
  const ack: Acknowledge = {
    adopt: (d) => { exampleGone(); writeBack.adopt(d) },
    clean: () => {
      dirty = false; dirtyEl.hidden = true; dirtyEl.title = ''
      // Saved and closed before the timer, the backup was of the work BEFORE this
      // save, and the next opening offered it as if something had been lost.
      if (backupDue && !isBodySealed()) { backupDue = false
        copied = keepCopy().then(() => {})
      }
    },
  }
  let wbTag: HTMLElement | null = null
  async function runWriteBack(): Promise<void> {
    if (saving.superseded || saving.ask) return
    // Through the queue, on the snapshot. write-back's own `lastWritten`
    // records the bytes it wrote, so it adopts itself — `adopt` here would
    // also reset its failure state, which is its own to manage.
    const out = await saveRevision(store, (snap) => writeBack.run(snap, store.readOnly || saving.fresh !== undefined || saving.ask),
      (r) => r.outcome.kind === 'wrote' ? 'open-file' : 'nowhere',
      { adopt: () => {}, clean: ack.clean })
    if (out.kind !== 'done') return
    const { notice } = out.value
    if (!notice) return
    if (notice.say === 'failed') {
      // INTERRUPTS, unlike a success. The file on disk is now older than the
      // screen and the author has no other way to find that out — the unsaved
      // dot cannot distinguish "not written yet" from "cannot be written".
      dirty = true
      dirtyEl.hidden = false
      dirtyEl.title = t('The last automatic save to the file failed. Press ⌘S.')
      toast(t('Could not save to the file automatically — {why}. Your changes are still here; press ⌘S.', { why: notice.why }))
      return
    }
    // The bytes are on disk. Clearing the dot is the whole point — and it
    // was done above by `saveRevision`, ONLY if no edit landed while they were
    // being written. An edit that did keeps the dot on and the next cycle
    // writes it.
    if (notice.say === 'recovered') toast(t('Saved to the file — automatic saving is working again.'))
    wbTag ??= app.querySelector<HTMLElement>('.dx-wb')
    if (!wbTag) return
    wbTag.textContent = t('Saved')
    wbTag.hidden = false
    clearTimeout(wbTimer)
    wbTimer = window.setTimeout(() => { if (wbTag) wbTag.hidden = true }, 1800)
  }
  let wbTimer: number | undefined
  // --- live collaboration.
  //
  // The session is CONSTRUCTED for every workbook but connects to nothing
  // unless the file arrived carrying credentials or the reader opts in this
  // session (`shareEligible`) — a freshly created workbook must never phone
  // home (PLATFORM §5).
  //
  // The rid block is set FIRST and before any edit can happen. Two replicas
  // minting the same rid for different rows would merge them into one and lose
  // a row, and rid is identity everywhere — the CRDT node key, overrides,
  // comments. See model.ts's partitioning note.
  const sync = new SyncSession(store)
  setRidBlock(ridBase(ridBlockFor(sync.actor)))
  sync.onActor = (actor) => setRidBlock(ridBase(ridBlockFor(actor)))
  // Every file written from here carries the sync state, when it is shared.
  savingFor(store).stamp = (d) => sync.stampInto(d)
  savingFor(store).wrote = (d) => sync.wrote(d)
  sheetFilter.opened(true)
  // What the others will not get, or not yet. Nothing said so before.
  sync.onNotice((n) => {
    if (n.code === 'too-large') toast(t('One change is too large to share live. The others don’t have it. Your later changes still reach them.'))
    else if (n.code === 'room-full') toast(t('The live session is full, so your latest changes are not reaching the others. They are kept in this workbook.'))
    else if (n.code === 'left-out') toast(t('Some of what was written on “{name}” before it was deleted could not be brought back.', { name: n.sheet ?? '' }))
    else if (n.code === 'not-back') toast(t('“{sheet}”: what somebody else had just written in {cells} could not be brought back. Nobody who has it is here.', { sheet: n.sheet ?? '', cells: n.cells?.length ? n.cells.slice(0, 5).join(', ') + (n.cells.length > 5 ? ' …' : '') : t('Comment') }))
    else if (n.code === 'file-full') tell(findingsEl, 'file-full', [1], () => ({ message: t('This workbook’s history of changes no longer fits into its file. Whoever opens the file later may see something else than the others do. Choose “{command}” and share that one.', { command: t('Save as new workbook…') }) }))
    else if (n.code === 'older-dash') toast(t('This workbook is also open in an older version of dash. What is written there does not arrive here, nor the other way round. Open it there with this version.'), true)
    else if (n.code === 'older-room') toast(t('The live session holds changes that were made in an older version of dash. They do not arrive here. Save the workbook there, and open that file with this version.'), true)
    else if (n.code === 'newer-dash') toast(t('This workbook is also open in a newer version of dash. What is written there does not arrive here, nor the other way round. Open it here with that version.'), true)
    else if (n.code === 'storage-failed') toast(t('Your latest changes have not reached the others yet. Trying again.'))
  })
  // Half the workbook may be another at once: who did that, and what it is.
  sync.onVersion = ({ name, at, undone }) => { const who = name || t('Somebody else'); toast(undone ? t('{name} undid that: the earlier content is back.', { name: who }) : at === null ? t('{name} replaced the content of this workbook.', { name: who }) : t('{name} put back the version from {when}.', { name: who, when: new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) }), true) }
  // A table that grows (growthui.ts). Only its own line in the strip is taken away again.
  installGrowth({ store, grid, names: () => sync.state, say: (m, stands) => toast(m, stands), strip: (of, n) => { if (n) { showFindings(findingsEl, [n]); findingsEl.dataset.of = of } else if (findingsEl.dataset.of === of) showFindings(findingsEl, []) }, showing: () => (findingsEl.hidden ? null : findingsEl.dataset.of ?? '') })
  // Rows and columns that come and go under this person's hands (gridshift.ts).
  const quoted = (list: string[]): string => list.slice(0, 3).map((s) => `“${s}”`).join(', ') + (list.length > 3 ? ' …' : '')
  sync.onLines((s, own) => {
    if (!own) linesOf?.(s)
    const typing = !own && document.activeElement === fxEl, at = (typing && grid.barAt ? grid.barAt : grid.sel.cursor)[s.axis]
    grid.linesMoved(s, own)
    if (!typing) return
    if (s.count < 0 && s.sheet === grid.showingId() && at >= s.at && at < s.at - s.count) {
      // the cell in the bar is gone: Enter would write into the one that took its place
      const text = fxEl.value, typed = text !== fxValueAtFocus
      fxDrop()
      if (typed) grid.onEditLost?.(s.axis, text)
      return
    }
    if (!fxEl.value.startsWith('=')) return
    // a formula being typed in the bar points there too
    const m = shiftReader(s.sheet, s.axis, s.at, s.count, sheetNames(store.doc.sheets)), to = (x: string): string => m.text(x, grid.showingId())
    const [a, b] = [fxEl.selectionStart ?? 0, fxEl.selectionEnd ?? 0], v = fxEl.value
    fxEl.value = to(v)
    fxValueAtFocus = to(fxValueAtFocus)
    fxEl.setSelectionRange(to(v.slice(0, a)).length, to(v.slice(0, b)).length)
  })
  sync.onSeats((s) => {
    seatsOf?.(s)
    const typing = document.activeElement === fxEl, went = grid.recordsMoved(s, typing)
    if (!went) return
    if (went.to < 0) {
      if (!typing) return
      const text = fxEl.value, typed = text !== fxValueAtFocus
      fxDrop()
      if (typed) grid.onEditLost?.('row', text)
      return
    }
    if (typing) {
      const [a, b] = [fxEl.selectionStart ?? 0, fxEl.selectionEnd ?? 0], v = fxEl.value, to = (x: string): string => followRow(x, went.row, went.to)
      fxEl.value = to(v)
      fxValueAtFocus = to(fxValueAtFocus)
      fxEl.setSelectionRange(to(v.slice(0, a)).length, to(v.slice(0, b)).length)
    }
    toast(t('Somebody else sorted this list. The cell you were in is {cell} now.', { cell: canvasKey(went.to, went.col) }))
  })
  // (theirs stands for everybody; undo brings this person's own order back)
  sync.onOutsorted = (id) => toast(t('Somebody else sorted “{sheet}” at the same moment, and their order stands. If you need yours, sort again.', { sheet: store.doc.sheets.find((x) => x.id === id)?.name ?? '' }), true)
  // A formula being typed says the tabs as they were called when it was begun, also when a colleague renames one meanwhile.
  // `on` is what is typed in: the grid, the bar, a field of a panel, or a whole dialog, which says it after it has closed.
  let typedIn: unknown = null
  const begins = (on: unknown): void => { if (on !== typedIn) sync.state.types(false); typedIn = on; sync.state.types(true) }
  // (going to another window ends nothing)
  const ends = (on: unknown): void => { if (on !== typedIn || !document.hasFocus()) return; typedIn = null; sync.state.types(false) }
  grid.onTyping = (on) => (on ? begins(grid) : ends(grid))
  const fieldOf = (e: Event): Element | null => {
    const a = e.target instanceof Element ? e.target : null
    return a === fxEl ? a : a?.closest('.dg-sizer') ? null : a?.closest('[role=dialog]') ?? a?.closest('input, textarea') ?? null
  }
  document.addEventListener('focusin', (e) => { const f = fieldOf(e); if (f) begins(f); else if (typedIn instanceof Element && !typedIn.isConnected) ends(typedIn) })
  // (a letter typed after Enter, in the same field, begins the next one)
  document.addEventListener('input', () => { if (typedIn) sync.state.types(true) }, true)
  document.addEventListener('focusout', (e) => {
    const f = fieldOf(e)
    if (f?.matches('[role=dialog]')) setTimeout(() => { if (!f.isConnected) ends(f) }); else if (f) ends(f)
  })
  sync.onTaken = (s) => {
    if (s.axis !== 'type') { taken(s); return }
    // (what the other window gives back when it hears of it is not lost: asked again in a moment)
    setTimeout(() => { const said = notThere(store.doc, s); if (said.length) taken({ ...s, said }) }, 2_000)
  }
  const taken = (s: Parameters<NonNullable<typeof sync.onTaken>>[0]): void => tell(findingsEl, s.retyped ? 'retyped' : s.axis, s.said, (said) => ({ message: (s.retyped ? t('Somebody else deleted a column whose type you had changed: {what}. If they undo that, it comes back with your type.') : s.axis === 'type' ? t('Somebody else changed the type of the column you had just typed in. Not in it: {what}.') : s.axis === 'range' ? t('Somebody else made a spreadsheet of the dataset you had just typed in. Not in it: {what}. If they undo that, it comes back.') : s.axis === 'sheet' ? t('Somebody else deleted a sheet you had just typed in: {what}. If they undo that, it comes back.') : s.axis === 'row' ? t('Somebody else deleted a row you had just typed in: {what}. If they undo that, it comes back.') : t('Somebody else deleted a column you had just typed in: {what}. If they undo that, it comes back.')).replace('{what}', () => quoted(said)) }))
  // Two wrote in one place at the same moment, and theirs stands: the same for everybody, and this person is told (sync/clash.ts)
  const clashed = (l: Clash[]): Notice => {
    const first = l[0], one = (x: string): string => (x === '' ? t('(empty)') : `“${x}”`), back = l.filter((c) => c.back !== undefined)
    return {
      message: l.length === 1 ? t('Somebody else wrote in the same place at the same time, and theirs stands: {theirs}. You had written: {yours}.', { theirs: one(first.theirs), yours: one(first.yours) })
        : t('Somebody else wrote in the same places at the same time, and theirs stands. Places: {n}. You had written: {yours}.', { n: l.length, yours: l.slice(0, 3).map((c) => one(c.yours)).join(', ') + (l.length > 3 ? ' …' : '') }),
      actions: [{ label: t('Show'), run: () => showPlace(first), stays: true }, ...(back.length === l.length ? [{ label: t('Put mine back'), run: () => putBack(l), stays: true as const }] : [])],
    }
  }
  const showPlace = (c: Clash): void => {
    const s = store.doc.sheets.find((x) => x.id === c.sheet), now = sync.placeNow(c), ref = now?.at ? parseRef(now.at) : null
    if (!s || !now) { toast(t('That place is not there any more.')); return }
    grid.setSheet(s.id)
    if (ref) { grid.goTo(ref.row, ref.col); return }
    if (s.kind !== 'table') return
    const hidden = hiddenSet(s), col = s.columns.filter((x) => !hidden.has(x.id)).findIndex((x) => x.id === c.col), row = c.rid === undefined ? 0 : rleIndex(s.rids, c.rid), order = store.order[s.id], shown = order ? order.indexOf(row) : row
    if (col < 0 || shown < 0) { toast(t('That row is hidden by the current filter.')); return }
    grid.goTo(shown, col)
  }
  /** What they had written, as the place has it by now (a number among choices is its word); undefined where it cannot be there so */
  const asThere = (c: Clash): { patches: Patch[]; text: string } | undefined => {
    const s = store.doc.sheets.find((x) => x.id === c.sheet), now = sync.placeNow(c)
    if (!s || !now) return undefined
    if (s.kind === 'canvas') { const { f: _f, ...had } = s.cells[now.at!] ?? {} as CanvasCell; return { patches: [{ op: 'setCanvasCells', sheet: s.id, cells: { [now.at!]: { ...had, v: c.back as CanvasCell['v'] } } }], text: textOf(c.back) } }
    if (s.kind !== 'table') return undefined
    const col = s.columns.find((x) => x.id === c.col)!
    if (c.rid === undefined) return { patches: [{ op: 'setColumn', sheet: s.id, col: col.id, patch: { name: c.back } }], text: textOf(c.back) }
    const v = c.back === null || Array.isArray(c.back) || !(col.kind === 'multi' || col.type === 'text' || col.type === 'enum') ? c.back : String(c.back)
    const patches = gateKindWrites(store.doc, [{ op: 'setCells', sheet: s.id, col: col.id, rids: [c.rid], v: [v] }]), put = patches.flatMap((p) => (p.op === 'setCells' && p.sheet === s.id && p.col === col.id && p.rids.includes(c.rid!) ? [p.v[p.rids.indexOf(c.rid!)]] : []))
    // (a rating of 22 is no 5; a word that names no record stays the word)
    return put.length && (col.kind === 'link' || textOf(put[0]) === textOf(v) || (Array.isArray(put[0]) && put[0].join() === String(v).split(',').map((x) => x.trim()).filter(Boolean).join())) ? { patches, text: textOf(put[0]) } : undefined
  }
  // (an edit like any other, which has seen theirs. What could not be put back stays in the notice)
  const putBack = (l: Clash[]): void => {
    const puts = l.flatMap((c) => { const x = asThere(c); return x ? [{ c, ...x }] : [] }), one = new Map<string, Patch>()
    for (const p of puts.flatMap((x) => x.patches)) {
      const k = p.op === 'setCells' ? `d ${p.sheet} ${p.col}` : p.op === 'setCanvasCells' ? `s ${p.sheet}` : `${one.size}`, had = one.get(k)
      if (had?.op === 'setCells' && p.op === 'setCells') { had.rids.push(...p.rids); had.v.push(...p.v) } else if (had?.op === 'setCanvasCells' && p.op === 'setCanvasCells') Object.assign(had.cells, p.cells); else one.set(k, structuredClone(p))
    }
    if (one.size) store.commit([...one.values()])
    const there = new Set(puts.filter((x) => sync.placeNow(x.c)?.text === x.text).map((x) => x.c)), left = l.filter((c) => !there.has(c))
    retell(findingsEl, 'clash', () => left)
    if (left.length) toast(t('Not put back: {n}. The place is gone, is protected, or cannot take it. What you had written stays in the notice.', { n: left.length }))
  }
  // (theirs may have changed since, and whoever has written there again themselves needs no notice)
  const reclash = (): void => retell(findingsEl, 'clash', (lost) => {
    let news = false
    const left = (lost as Clash[]).flatMap((c, i) => { const now = i < 200 ? sync.placeNow(c) : undefined; if (now?.own) { news = true; return [] } if (now && now.text.slice(0, 80) !== c.theirs) { news = true; return [{ ...c, theirs: now.text.slice(0, 80) }] } return [c] })
    return news ? left : null
  })
  store.on('doc', reclash)
  sync.onClash = (l) => tell(findingsEl, 'clash', l, clashed)
  grid.onSlowRule = () => { toast(t('A conditional format on this sheet takes too long to work out, so it paints nothing. Its rule says so in the Format panel.'), true); panels?.refresh?.() }
  if (grid.slowRule) setTimeout(() => grid.onSlowRule?.())
  grid.onEditLost = (axis, text) => {
    if (text.trim()) showFindings(findingsEl, [{ message: (axis === 'locked' ? t('This place is protected by now. You had typed: {what}') : axis === 'sheet' ? t('Somebody else deleted the sheet you were typing in. You had typed: {what}') : axis === 'row' ? t('Somebody else deleted the row you were typing in. You had typed: {what}') : t('Somebody else deleted the column you were typing in. You had typed: {what}')).replace('{what}', () => `“${text}”`) }])
    grid.focusGrid()
  }
  grid.onSheetGone = () => {
    if (document.activeElement !== fxEl) return
    const text = fxEl.value, typed = text !== fxValueAtFocus
    fxDrop()
    if (typed) queueMicrotask(() => grid.onEditLost?.('sheet', text))
  }
  sync.onKept = (s) => toast((s.axis === 'cell' ? t('Cells kept because somebody else has changed them: {n}') : s.axis === 'row' ? t('Rows kept because somebody else has filled them in: {n}') : t('Columns kept because somebody else has filled them in: {n}')).replace('{n}', String(s.count)))
  sync.onRefused = (x) => toast(x ? t('That was not undone: somebody else has given the column “{column}” the type {type} since, and it keeps that.', { column: x.column, type: t(TYPE_LABEL[x.type]) }) : t('That was not undone: what it was about has been changed, replaced or deleted since.'))
  sync.onApart = (names) => showFindings(findingsEl, [{ message: t('Rows or columns were moved in this copy without a record of it, so it cannot be merged safely with the shared one. Your version is a tab of its own: {names}').replace('{names}', () => quoted(names)) }])
  ;(window as unknown as Record<string, unknown>).__sync = sync
  // Cell history + Show changes: read the version timeline and these registers.
  mountCellHistory({ store, grid, sync, app })
  // the @mention picker offers live collaborators' names alongside authors
  comments.peerNames = () => sync.peers().filter((p) => !p.unnamed).map((p) => p.name) // an address gets into a workbook when its owner types it

  store.on('doc', markDirty)
  // sharing switched on/off or keys rotated: no data edit, but the file is behind
  store.on('unsaved', markDirty)

  // The wordmark and the version chip open About. Mounted AFTER markDirty
  // exists — it takes it as the dirty signal for the edits it makes itself.
  const aboutHooks = {
    store,
    // KIND-AGNOSTIC. `planReplace` is asked "which sheet is the reader on, so
    // the new workbook can keep them there" — and on a spreadsheet the narrowing
    // accessor answered that question by throwing, out of About's own restore.
    showingSheet: () => grid.showingId(),
    showSheet: (id: string) => grid.setSheet(id),
    onDirty: markDirty,
    ack,
    // so Offline mode can HANG UP an open relay socket, not merely refuse the
    // next connection — a switch that leaves the current one running is not one
    sync,
  }
  // THE SHARE BUTTON AND ITS POPOVER (shareui.ts) — spaces' panel: your name,
  // People, Share a copy, and an explicit Go live. It replaced a one-click
  // "Start live session" chip that went live with no popover at all.
  // LIVE PRESENCE (presenceui.ts): peers' selections over the grid, their dots
  // on the tabs, avatars to follow. Our own selection goes out on every move,
  // deduped and throttled by the session — view state, never the document.
  sheetCharts = new SheetCharts({ store, grid, panels: () => panels, view: canvasView })
  const presence = mountPresence({ session: sync, grid, store, toast, goToSheet: (id: string) => grid.setSheet(id) })
  const sendSel = () => sync.setSelection(grid.showingId(), grid.presenceSel())
  const selMoved = grid.onSelectionChange
  grid.onSelectionChange = (summary, ref, value) => { selMoved?.(summary, ref, value); sendSel() }
  const sheetMoved = grid.onSheetChange
  grid.onSheetChange = (id) => { sheetMoved?.(id); sendSel() }
  sendSel()
  const share = new ShareUi({
    store,
    unsaved: () => dirty,
    session: sync,
    toast,
    goToSheet: (id: string) => grid.setSheet(id),
    follow: (actor: string) => presence.follow(actor),
    shareCopy: async (kind: ShareKind) => {
      if (kind === 'reading') {
        await writeExport(readingCopy(savingFor(store).letter ? fileCopy(store) : store.doc), 'viewonly',
          t('Reading copy saved — it opens read-only, with none of this workbook’s keys'))
        return
      }
      // A live copy is useless to its recipient unless this copy is live too,
      // so sharing one goes live on the way out — as in spaces and slides.
      if (!(await share.goLive())) return
      let out = kind === 'invite' ? await inviteCopy(store.doc) : readerCopy(store.doc)
      if (out && kind === 'invite') {
        // the state and the content have to be of one moment
        for (let at = -1; at !== store.revision;) {
          at = store.revision
          out = await inviteCopy(withUsedWords(store.doc))
          if (!out) break
          if (at === store.revision) sync.stampInto(out, { edits: false })
        }
      }
      if (!out) {
        toast(kind === 'invite'
          ? t('Only the owner of this workbook can invite people')
          : t('This workbook has no live session to follow'))
        return
      }
      await writeExport(out, kind === 'invite' ? 'invite' : 'viewonly', kind === 'invite'
        ? t('Editor copy saved — recipients join live with edit access')
        : t('Read-only copy saved — it follows the live session, view only'))
      sync.staysOff(true) // (reset while the file dialog was up: the copy leads nowhere, and this says so in place of “saved”)
    },
  })
  app.querySelector('.dx-share-slot')!.replaceWith(share.wrap)
  share.wrap.before(presence.avatars)
  // A workbook that ARRIVED shared — a file saved after somebody shared it, an
  // invite, a view-only copy — rejoins its room. A fresh workbook and a
  // template do not: `shareEligible` is false until the reader shares.
  share.tryJoin()
  store.on('doc', () => share.tryJoin())
  mountAbout(app, aboutHooks)
  // PLATFORM §6: the signed update check, once, at launch. It badges ⓘ rather
  // than interrupting. `shouldCheckAtLaunch` gates it on a SAVED workbook, the
  // check not opted out, and Offline mode off.
  checkAtLaunch({ saved })
  // About's door is the wordmark — a real <button> now, armed by mountAbout —
  // as in slides; on a phone ⋯ carries an About row too (topbar.ts).
  // The keyboard, made findable: a ? button beside About, and the ? key. The
  // card is GENERATED from select.ts's key map, so a binding added there shows
  // up here with no edit.
  mountHelp(app)
  void pruneOld()

  // --- the READ half of autosave, and opening a file by dropping it ---------
  //
  // Recovery was WRITE-ONLY: `putRecovery` ran on every debounced edit and
  // nothing ever read a snapshot back, so a crash lost work that was sitting
  // in IndexedDB the whole time.
  //
  // And nothing intercepted a file drop, so dropping anything on the window
  // hit the browser default and NAVIGATED AWAY from the workbook — taking
  // unsaved edits with it. That, not convenience, is why dropopen exists.
  //
  // Both go through the same swap: `Grid.sheet` throws when the sheet id it
  // holds is missing and it reads that from the FIRST `doc` listener, so a
  // workbook with different sheet ids takes the chart and the dirty flag down
  // with it. about.ts's `planReplace` is the fix, and it is shared, not copied.
  const openHost = {
    store,
    // KIND-AGNOSTIC. `planReplace` is asked "which sheet is the reader on, so
    // the new workbook can keep them there" — and on a spreadsheet the narrowing
    // accessor answered that question by throwing, out of About's own restore.
    showingSheet: () => grid.showingId(),
    showSheet: (id: string) => grid.setSheet(id),
    afterSwap: (next: DashDoc) => {
      // the chrome nothing else refreshes: the title field is written once at
      // boot and thereafter only by its own input handler
      titleEl.value = next.title
      document.title = tabTitle(next.title)
      sheetFilter.opened()
    },
    session: sync,
    opened: () => embedded,
  }
  stackBars('.dxr-bar')
  opening = mountRecovery(openHost).catch(() => {})
  onLateRecovery((snap, opened) => snap.docId === store.doc.docId && mountRecovery(openHost, snap, opened as DashDoc))
  mountDropOpen({
    ...openHost,
    importText: (text: string, source: string) => applyImport(store, findingsEl, grid, text, source),
    notice: (message: string | ReadonlyArray<{ message: string }>) =>
      showFindings(findingsEl, (typeof message === 'string' ? [{ message }] : message) as never),
    dirty: () => typing() || dirty,
  })

  titleEl.addEventListener('input', () => {
    store.commit({ op: 'setTitle', title: titleEl.value })
    document.title = tabTitle(titleEl.value)
  })

  // --- the top-bar dropdowns.
  // Two rules, and they are the whole of it: a trigger toggles its own group,
  // and ANY click outside shuts every group. The second rule has to be
  // pointerdown on the document — a menu that survives the click that opened
  // the next one leaves two panels overlapping, which is how a bar with one
  // menu is fine and a bar with two is not.
  //
  // Note the menus are NOT rebuilt per width: at wide widths CSS gives the
  // group `display: contents` and its buttons sit in the bar, so `.open` is
  // simply inert. Nothing moves, so nothing loses a listener.
  // NESTED: on a phone the Data menu, Share and 🌐 sit INSIDE ⋯, so a trigger
  // or a press must never shut the menu it is itself inside (`shutMenus`
  // keeps the ancestors of what it is told to keep).
  for (const trig of app.querySelectorAll<HTMLElement>('.dx-dd-trig')) {
    trig.addEventListener('click', (e) => {
      e.stopPropagation()
      const dd = trig.closest('.dx-dd')!
      const opening = !dd.classList.contains('open')
      shutMenus(app, dd)
      dd.classList.toggle('open', opening)
    })
  }
  // a menu item is a command: run it and get out of the way
  for (const item of app.querySelectorAll('.dx-menu .dx-btn')) {
    item.addEventListener('click', () => shutMenus(app))
  }
  document.addEventListener('pointerdown', (e) => {
    const dd = (e.target as HTMLElement | null)?.closest?.('.dx-dd')
    shutMenus(app, dd)
  })
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') shutMenus(app) })
  installMenuKeys({ shut: () => shutMenus(app), back: () => grid.focusGrid() })

  // --- actions
  app.querySelector('[data-act="save"]')!.addEventListener('click', () => { void doSave() })
  // "Start empty" — slides' item with dash's nouns: every sheet goes and ONE
  // blank SPREADSHEET takes their place, as ＋ makes one: nobody who begins with
  // nothing expects a dataset. CONTENT ONLY: the docId, the title,
  // the theme and the live session stay ("Save as new workbook…" is the action
  // that changes identity). One commit, so ⌘Z brings the whole workbook back.
  //
  // THE BLANK SHEET TAKES THE ID OF THE SHEET ON SCREEN. `Grid.sheet` throws
  // when the id it holds names nothing, and its `doc` listener runs first —
  // tabs.ts's beforePatch steers the grid off a doomed sheet, but here every
  // existing sheet is doomed and the new one does not exist yet. Replacing the
  // showing sheet IN PLACE means the grid never points at nothing, on the way
  // in or on the ⌘Z back out.
  const startEmpty = (): void => {
    if (store.readOnly) return
    // what is being typed is somebody's: entered, or (it cannot be) a reason to ask
    const open = typing(), doc = store.doc
    // no question while it is still our own example: nobody's work is in it
    if ((!example || open) && !window.confirm(t('Replace all {n} sheets with one blank sheet? ⌘Z undoes this.', { n: String(doc.sheets.length) }))) return
    const cur = grid.showingId()
    const keepId = doc.sheets.some((s) => s.id === cur) ? cur : mintSheetId(doc)
    const patches: Patch[] = [{ op: 'setSheet', id: keepId, sheet: blankSpreadsheet(keepId, t('Sheet{n}', { n: '1' })) }]
    for (const s of doc.sheets) if (s.id !== keepId) patches.push({ op: 'setSheet', id: s.id, sheet: undefined })
    for (const name of Object.keys(doc.measures ?? {})) patches.push({ op: 'setMeasure', name, measure: undefined })
    const drop = ['story', 'chart', 'names', 'views'].filter((k) => k in doc)
    if (drop.length) patches.push({ op: 'setDocProps', props: {}, drop })
    store.commit(patches)
    grid.setSheet(keepId)
    grid.revealCell(0, 0, { focus: true })
  }
  // The line under the untouched example (startline.ts). Changed, shared or
  // saved, it is somebody's workbook.
  if (example) {
    const line = startLine(startEmpty, () => { line.remove(); grid.focusGrid() })
    exampleGone = () => { example = false; line.remove() }
    app.append(line)
    store.on('doc', exampleGone)
    store.on('unsaved', exampleGone)
  }
  const saveMenu = installSaveMenu({
    button: app.querySelector<HTMLElement>('[data-act="save"]')!,
    store,
    save: doSave,
    ack,
    about: aboutHooks,
    startEmpty: () => startEmpty(),
  })
  // THE BAR'S FIT, its phone fold and the 🌐 menu (topbar.ts). Installed LAST,
  // once Share, Save's split and ? are all in the bar: the fold captures the
  // authored order to replay it, and measures the bar as it really is.
  const topbar = installTopbar({
    app,
    fillSaveAs: (into, close) => saveMenu.fill(into, close),
    openAbout: () => openAbout(aboutHooks),
    openSettings: () => openSettings(aboutHooks),
    afterLocale: () => {
      panels?.refresh()
      grid.paint()
      share.sync()
      comments.refresh()
      gateActions(true)
      topbar.fit()
    },
  })
  // COMMENT, the toolbar tool (it was a floating pill over the grid).
  app.querySelector('[data-act="comment"]')!.addEventListener('click', () => remark())
  // Insert ▸ Table: Format as table over data, a new empty table over nothing (tableizeui.ts)
  const tableize: TableizeHost = {
    store, grid, say: toast,
    report: (f) => showFindings(findingsEl, [...f.filter((x) => x.severity === 'suspicious'), ...f.filter((x) => x.severity !== 'suspicious')]),
  }
  app.querySelector('[data-act="table"]')!.addEventListener('click', () => formatOrInsertTable(tableize))
  grid.onPlacedMenu = (id) => askConvertToRange(tableize, id)

  // ⌘K / ⇧⌘P — THE COMMAND PALETTE (palette.ts, paletteui.ts). Every command
  // is a route to a door that already exists: a bar button is clicked, a key is
  // pressed at the grid, and the verbs below call what their menu item calls.
  const palCol = (): { sheet: TableSheet; colId: string } | null => {
    const sheet = shownSheet()
    if (!sheet || sheet.kind !== 'table' || pivotShown) return null
    const col = grid.visibleColumns()[grid.sel.cursor.col]
    return col ? { sheet, colId: col.id } : null
  }
  const palNewSheet = (kind: 'table' | 'canvas'): void => {
    app.querySelector<HTMLElement>('.dx-tab-add-more')?.click()
    document.querySelector<HTMLElement>(`.dx-tab-menu-kinds .dx-tab-menu-row[data-kind="${kind}"]`)?.click()
  }
  installPalette({
    app,
    readOnly: () => store.readOnly,
    kind: () => (pivotShown ? 'pivot' : shownKind()),
    focusGrid: () => grid.focusGrid(),
    hooks: {
      settings: () => openSettings(aboutHooks),
      versionHistory: () => openVersionHistory(aboutHooks),
      startEmpty: () => startEmpty(),
      saveNew: () => saveMenu.press('save-new'),
      setPassword: () => saveMenu.press('set-password'),
      newDataset: () => palNewSheet('table'),
      newSpreadsheet: () => palNewSheet('canvas'),
      // the panel's "Freeze to here" toggle, and the filter menu's unfreeze
      freeze: () => { const c = palCol(); if (c) store.commit(freezeThroughPatch(c.sheet, c.colId)) },
      unfreeze: () => { const c = palCol(); if (c) store.commit(freezeAt(c.sheet, readFrozen(c.sheet).rows, 0) as Patch) },
      sortAsc: () => { const c = palCol(); if (grid.canvas) sheetFilter.sort('asc'); else if (c) grid.addSort(c.colId, 'asc') },
      sortDesc: () => { const c = palCol(); if (grid.canvas) sheetFilter.sort('desc'); else if (c) grid.addSort(c.colId, 'desc') },
      filter: () => { if (grid.canvas) { if (!sheetFilter.open()) sheetFilter.toggle() } else filterHere() },
      condFmt: () => panels?.reveal(t('Conditional formatting')),
      validation: () => panels?.reveal(t('Validation')),
      // the Share menu's own row, its gate and its toast (shareui.ts)
      goLive: () => share.goLiveNow(),
      importList: () => { if (!showImport()) toast(t('No Excel file has been imported in this window yet.')) },
      dayOrder: () => askDayOrder('3/4/2026', null),
      nextChart: () => { if (!sheetCharts.next()) toast(t('There are no charts on this sheet.')) },
    },
    can: {
      freeze: () => (palCol() ? '' : t('This action needs a dataset sheet, and the sheet on screen is not one.')),
      unfreeze: () => { const c = palCol(); return c && readFrozen(c.sheet).cols > 0 ? '' : t('No columns are frozen.') },
      goLive: () => share.goLiveRefusal(),
      // (a file that has one offers Remove password… in Save ▾ instead)
      setPassword: () => (isEncryptionActive() ? null : ''),
    },
  })
  // Insert ▸ Checkbox (checkcell.ts): pressed twice, it takes them away again.
  app.querySelector('[data-act="checkbox"]')!.addEventListener('click', () => { grid.setCheckboxes(); grid.focusGrid() })
  // FORMAT, on a phone: the properties panel's own toggle, from the bar.
  app.querySelector('.dx-format-btn')!.addEventListener('click', () => panels?.toggle('right'))
  // …AND AN OBVIOUS CLOSE ON THE PANEL ITSELF. On a phone the drawer covers
  // two thirds of the screen, and the only way out was a 16px chevron on its
  // edge. A ✕ at its top (shown by the phone media query only), and — as every
  // sheet on a phone answers to — a tap outside it. The panel rebuilds its
  // children wholesale, so the ✕ is put back whenever it goes missing.
  const rightPanel = app.querySelector<HTMLElement>('.dp-panel.dp-right')
  if (rightPanel) {
    const closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'dx-btn dx-panel-close'
    closeBtn.textContent = '✕'
    closeBtn.title = t('Hide properties (])')
    closeBtn.setAttribute('aria-label', closeBtn.title)
    closeBtn.addEventListener('click', () => { if (!rightPanel.classList.contains('dp-shut')) panels?.toggle('right') })
    const ensureClose = () => { if (rightPanel.firstChild !== closeBtn) rightPanel.prepend(closeBtn) }
    ensureClose()
    new MutationObserver(ensureClose).observe(rightPanel, { childList: true })
    document.addEventListener('pointerdown', (e) => {
      if (window.innerWidth >= 700 || rightPanel.classList.contains('dp-shut')) return
      const tgt = e.target as Element | null
      if (!tgt || rightPanel.contains(tgt) || tgt.closest('.dx-bar, .dp-resizer, .dx-about-back, .dx-pop, .dxc-pop')) return
      panels?.toggle('right')
    }, true)
  }
  const undoBtn = app.querySelector<HTMLButtonElement>('[data-act="undo"]')!
  const redoBtn = app.querySelector<HTMLButtonElement>('[data-act="redo"]')!
  undoBtn.addEventListener('click', () => { store.undo() })
  redoBtn.addEventListener('click', () => { store.redo() })
  // A button that is always lit and sometimes does nothing teaches people that
  // the toolbar is decorative. Redo in particular is empty most of the time.
  //
  // ON A MICROTASK, and it has to be. `Store.undo` reads
  //
  //     this.redoStack.push(this.invert(e))
  //
  // and `invert` is what applies the patches and emits `doc` — so the emit
  // happens while the argument is still being evaluated, BEFORE the push. A
  // listener that reads `canRedo` synchronously sees the stack as it was a
  // moment ago and leaves Redo greyed out immediately after an undo, which is
  // the one instant it is certainly available. Measured exactly that before
  // this hop. Reading a beat later reads the truth, and unlike reordering the
  // store's emit it cannot disturb the collab session that listens to the same
  // event.
  const syncHistoryButtons = (): void => {
    undoBtn.disabled = store.readOnly || !store.canUndo
    redoBtn.disabled = store.readOnly || !store.canRedo
  }
  store.on('doc', () => queueMicrotask(syncHistoryButtons))
  syncHistoryButtons()
  app.querySelector('[data-act="export"]')!.addEventListener('click', () => {
    const sheet = dataset('export')
    // a query result exports what the grid shows, not its creation-time values
    if (sheet) exportCsv(store, liveSheet(store, sheet))
  })
  // PRINT. `shown` hands over the grid's computed columns for the sheet on
  // screen and nothing else — a formula column is derived, and recalculating it
  // a second time behind the grid is how the paper and the screen start to
  // disagree. The dialog reads `store.order` itself, which is the view vector
  // the footer, the chart, Find and the status bar all read.
  const printHost = {
    // Print reads `store.doc` and `store.order`. A query result prints what the
    // grid shows — its live rows, which are also the rows `order` indexes —
    // not the values stored when it was made (derived.ts `liveDoc`).
    store: new Proxy(store, {
      get: (tgt, k) => k === 'doc' ? liveDoc(tgt.doc, tgt.revision) : Reflect.get(tgt, k, tgt),
    }),
    shown: () => {
      const s = shownSheet()
      if (!s) return null
      return s.kind === 'table'
        ? { id: s.id, computed: grid.computed }
        : { id: s.id }
    },
    // Page setup (pagesetupui.ts) is reached from the Print dialog and goes
    // back to it when it closes.
    pageSetup: () => openPageSetup({
      store,
      sheetId: () => shownSheet()?.id ?? null,
      selection: () => (grid.canvas ? grid.sel.bounds() : null),
      back: () => openPrintDialog(printHost),
    }),
  }
  app.querySelector('[data-act="print"]')!.addEventListener('click', () => openPrintDialog(printHost))
  app.querySelector('[data-act="goalseek"]')!.addEventListener('click', () => {
    const sheet = shownSheet()
    if (!sheet || sheet.kind !== 'canvas') {
      showFindings(findingsEl, [{ message: actionReason('goalseek', shownKind()) }])
      gateActions(true)
      return
    }
    openGoalSeek({ store, sheetId: sheet.id, cursor: grid.sel?.cursor })
  })
  // Every edit works out what hangs on it. This is all of it from nothing, for whoever doubts what they see, and it
  // says whether anything on the screen was wrong.
  const recalcAll = (): void => {
    const wrong = recalculate(store.doc)
    cvValues = null
    grid.recalculated()
    syncBridge()
    if (!wrong.length) { toast(t('Everything was worked out again. All results are the same as before.')); return }
    console.error('[bento-calc] results that were not right:', wrong.slice(0, 20).join(', '))
    showFindings(findingsEl, [{ message: t('Some results on the screen were wrong and are right now ({n} cells). This is a mistake in dash: please report it.', { n: wrong.length }) }])
  }
  app.querySelector('[data-act="recalc"]')!.addEventListener('click', recalcAll)
  document.addEventListener('keydown', (e) => { if (e.key === 'F9' && e.altKey && (e.ctrlKey || e.metaKey) && !e.shiftKey) { e.preventDefault(); recalcAll() } })
  // Rows and columns without a right click: on a phone, and from the keyboard.
  app.querySelector('[data-act="lines"]')!.addEventListener('click', () => {
    const r = app.querySelector('.dg-cell.dg-cursor')?.getBoundingClientRect(), x = r ? r.left : 80, y = r ? Math.min(r.bottom, innerHeight - 320) : 80
    if (grid.canvas) openCanvasMenu(store, grid, 'lines', x, y, menuHooks)
    else if (shownKind() === 'table') openCellMenu(store, grid, grid.sel.cursor.row, grid.sel.cursor.col, x, y, menuHooks)
  })
  app.querySelector('[data-act="group"]')!.addEventListener('click', () => { grid.outlineCommand('group') })
  app.querySelector('[data-act="ungroup"]')!.addEventListener('click', () => { grid.outlineCommand('ungroup') })
  // ⌘P, and the browser's own print with it: every route to a printer now
  // builds the real printout rather than a page of application chrome.
  installPrint(printHost)
  app.querySelector('[data-act="import"]')!.addEventListener('click', () => {
    void pickCsv(store, findingsEl, grid)
  })
  // ⌘S and ⌘P while a cell is typed in, or a column or a tab is given its name: entered first, then saved or printed. (Those editors keep
  // every key to themselves.) What cannot be entered stays open and says why; the rest is saved, and nothing is printed without it.
  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase(), el = e.target as HTMLElement | null
    if (!(e.metaKey || e.ctrlKey) || e.altKey || (k !== 's' && k !== 'p') || !el?.closest) return
    if (el.closest('.dg-editing')) { if (!grid.leaveCell() && k === 'p') { e.preventDefault(); e.stopPropagation(); return } }
    else if (el.tagName === 'INPUT' && el.closest('.dg-h, .dx-tab')) el.blur()
    else return
    e.stopPropagation()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, bubbles: true, cancelable: true }))
    e.preventDefault()
  }, true)
  document.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey
    if (!mod) return
    const k = e.key.toLowerCase()
    if (k === 's') { e.preventDefault(); void doSave() }
    // ⌘Z AND ⌘⇧Z ARE NOT HANDLED HERE, and removing them from this listener is
    // a fix, not a tidy-up. The grid's own document listener (above) already
    // routes them through `keyToAction` → `Grid.handleKey` → `store.undo`, and
    // `preventDefault` does not stop propagation — so every ⌘Z ran BOTH and
    // undid TWO steps. Found while checking that one promotion is one undo:
    // pressing ⌘Z after it removed the new sheet AND the edit before it.
    // The grid's path is the right one to keep: it is the single key map
    // (select.ts) and it stands down inside a text input, so ⌘Z in the title
    // field is the browser's own text undo again rather than a document undo.
    // ⌘D / ⌘Enter fill down. THE MAP decides which keys mean fill; a fill
    // WRITES CELLS, which the selection model cannot do, so the verb lands here.
    else if (keyToAction(e)?.kind === 'fill') { e.preventDefault(); grid.fillDownSelection() }
    // ⌘⇧V / ⌘⌃V and ⌘⇧D. Beside `fill` for the reason `fill` is here: the
    // browser hands this file no `paste` event for a chord that is not its own,
    // and both of these WRITE CELLS.
    else if (keyToAction(e)?.kind === 'pasteSpecial') { e.preventDefault(); openPasteSpecial() }
    else if (keyToAction(e)?.kind === 'textToColumns') { e.preventDefault(); void textToColumns() }
    // ⌘T / ctrl+T (and ctrl+L): Format as table — Excel's keys, beside the
    // other chords that WRITE CELLS. Not from a field or a cell editor.
    else if (keyToAction(e)?.kind === 'formatTable') {
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      if (document.querySelector('.dx-about-back')) return
      e.preventDefault()
      formatOrInsertTable(tableize)
    }
    // ⌘⇧L — the filter of a spreadsheet, on and off; on a dataset, the menu of the column
    else if (keyToAction(e)?.kind === 'filter') {
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      e.preventDefault()
      if (grid.canvas) sheetFilter.toggle(); else filterHere()
    }
    // ⌘E — Flash Fill. Not while a field or a cell editor has the caret: there
    // the chord is the text box's business, as ⌘B is.
    else if (keyToAction(e)?.kind === 'flashFill') {
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      e.preventDefault()
      flashFill()
    }
    else {
      // ⌘B / ⌘I / ⌘U. Beside `fill` and for the same reason: `Grid.handleKey`
      // routes motion and clipboard, and a style write is neither — it is a
      // patch cellfmt.ts builds from the selection.
      const a = keyToAction(e)
      if (a?.kind === 'style') {
        // Not while a field or a cell editor has the caret: ⌘B in the title
        // box is the browser's business, and the grid's own key handler stands
        // down there for exactly this reason.
        const el = e.target as HTMLElement | null
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
        e.preventDefault()
        styleSelection(a.field)
      }
    }
  })

  /**
   * ⌘B / ⌘I / ⌘U over the selection, on EITHER kind of sheet.
   *
   * ONE PATCH, so it is ONE undo step however many cells are selected — the
   * rule cellprops.ts and cellfmt.ts both hold and both rigs pin. The two arms
   * differ only in how a selection becomes keys: A1 addresses on a spreadsheet,
   * `<colId>:<rid>` on a dataset, which is the whole difference between the
   * kinds showing through at the one place it has to.
   *
   * The toggle is decided from the CELLS, not from the cursor: every cell on →
   * turn it off, anything else → turn it all on (cellfmt.ts `toggleTarget`).
   */
  function styleSelection(field: AppearanceField): void {
    if (store.readOnly) return
    const ranges = grid.sel.ranges() as CellRange[]
    const canvas = grid.canvas
    if (canvas) {
      const keys = rangeKeys(ranges)
      if (!keys.length) return
      const p = stylePatch(canvas, keys, {
        [field]: toggleTarget(keys.map((k) => canvas.cells[k]), field) ? true : null,
      })
      // a placed table's cells take their look from the table, never per cell
      const routed = p ? grid.routeCanvasPatches(p, 'look') : []
      if (routed.length) store.commit(routed)
      return
    }
    let sheet: TableSheet
    try { sheet = grid.sheet } catch { return }
    const hidden = hiddenSet(sheet)
    const visible = sheet.columns.filter((c) => !hidden.has(c.id))
    const keys = overrideKeys(sheet, store.order[sheet.id], visible, ranges)
    if (!keys.length) return
    const p = appearancePatch(sheet, keys, {
      [field]: toggleTarget(keys.map((k) => sheet.cells?.[k]), field) ? true : null,
    })
    if (p) store.commit(p)
  }

  // --- Paste Special, and Text to Columns -----------------------------------
  //
  // Both live here, beside `fill` and `styleSelection`, for exactly the reason
  // those two do: they WRITE CELLS, which the selection model cannot do, and
  // `Grid.handleKey` routes motion and the clipboard and neither of these is
  // motion. Every DECISION either command makes is in pastespecial.ts and
  // tocolumns.ts, with no DOM and a rig each; what is left here is the gesture
  // — read the selection, ask the question, commit the patches, say what
  // happened.
  //
  // WHY THIS FILE REMEMBERS THE CLIP AND THE GRID'S OWN COPY IS NOT REUSED.
  // The grid keeps a private clip for ⌘V, and it holds values and formulas but
  // not appearance, which "formats only" is entirely about. More to the point
  // the browser delivers a `paste` EVENT only for its own paste chord: ⌘⇧V
  // never produces one, so a second chord has to read a clip this app kept.
  // So the snapshot is taken here, on the same keystroke, BEFORE the grid sees
  // it — ⌘X clears the selection, and a snapshot taken afterwards would be a
  // rectangle of blanks.

  /** Canonical row index of a rid — grid.ts's private `dataRow`, DOM-free. */
  const rowOfRid = (s: TableSheet, rid: number): number => {
    let i = 0
    for (const [start, count] of s.rids) {
      if (rid >= start && rid < start + count) return i + (rid - start)
      i += count
    }
    return -1
  }

  const shownCols = (s: TableSheet): Column[] => {
    const hidden = hiddenSet(s)
    return s.columns.filter((c) => !hidden.has(c.id))
  }

  /** What ⌘C / ⌘X last took: value, formula and appearance, per cell. */
  let clip: Clip | null = null
  // (cut and pasted, it is a copy of what is there now)
  grid.onCutPasted = (row, col) => {
    const cells = grid.canvas?.cells
    if (!clip?.cut || !cells) return
    clip = { kind: 'canvas', rows: clip.rows.map((l, i) => l.map((c, k) => { const { f: _f, ...rest } = c, f = cells[canvasKey(row + i, col + k)]?.f; return { ...rest, r: row + i, c: col + k, ...(isFormula(f) ? { f } : {}) } })) }
  }

  /**
   * Snapshot the selection.
   *
   * `v` IS THE COMPUTED VALUE, deliberately, and that is the opposite of what
   * `fillCells` reads. A fill copies a formula DOWN, so seeding it from the
   * result destroys the formula (scripts/test-dash-fill.ts); "paste values
   * only" asks for the result on purpose. Both are held here at once: `f` is
   * the source and `v` is what it printed, so no mode has to reconstruct
   * either. What neither may do is store an ERROR, and `refusesValue` is the
   * gate the plan runs every value through.
   */
  function rememberClip(cut: boolean): void {
    const b = grid.sel.bounds()
    const cv = grid.canvas
    if (cv) {
      const view = canvasView(cv)
      const rows: ClipCell[][] = [], hid = filteredOut(cv)
      for (let r = b.top; r <= b.bottom; r++) {
        if (runAt(hid, r)) continue // (as ⌘C: what a filter hides is not copied)
        const line: ClipCell[] = []
        for (let c = b.left; c <= b.right; c++) {
          const key = canvasKey(r, c)
          // Inside a placed table the clip holds what the TABLE shows, and
          // nothing of the grid cell hidden under it (placedgrid.ts).
          if (grid.placedAt(r, c)) { line.push({ r, c, v: grid.shownAt(r, c), look: {}, format: (grid.dressAt(r, c).format as string | undefined) ?? null }); continue }
          const cell = cv.cells[key]
          const fv = view.computed?.get(cellKey(r, c))
          const look = pickLook(cell as Record<string, unknown> | undefined)
          line.push({
            r, c,
            v: fv !== undefined ? fv : cell && 'v' in cell ? cell.v : null,
            ...(isFormula(cell?.f) ? { f: cell!.f } : {}),
            look: look ?? {},
            format: cell?.format ?? null,
            ...noteOf(cell),
          })
        }
        rows.push(line)
      }
      clip = { kind: 'canvas', rows, ...(cut ? { cut: true } : {}) }
      return
    }
    let s: TableSheet
    try { s = grid.sheet } catch { return }
    const vis = shownCols(s)
    const order = store.order[s.id]
    // GUARDED ON THE SHEET HAVING A CELL FORMULA AT ALL, the same guard
    // `canvasView` makes and for the same reason: `workbookSources` walks a
    // dataset rows × columns, and a 100k-row sheet must not pay that to copy
    // four cells.
    const live = !!s.cells && Object.keys(s.cells).some((k) => isFormula(s.cells![k]?.f))
    const results = live
      ? calculated(store.doc).get(s.id)?.values ?? new Map<string, unknown>()
      : new Map<string, unknown>()
    const rows: ClipCell[][] = []
    for (let r = b.top; r <= b.bottom; r++) {
      const line: ClipCell[] = []
      const rid = ridAt(s, order, r)
      const dr = rid < 0 ? -1 : rowOfRid(s, rid)
      for (let c = b.left; c <= b.right; c++) {
        const col = vis[c]
        if (!col || dr < 0) { line.push({ r: dr, c, v: null }); continue }
        const ci = s.columns.findIndex((x) => x.id === col.id)
        const over = s.cells?.[`${col.id}:${rid}`]
        const f = typeof over?.f === 'string' && over.f !== '' ? over.f : undefined
        const fv = f === undefined ? undefined : results.get(cellKey(dr, ci))
        const comp = grid.computed.get(col.id)
        const v = fv !== undefined ? fv
          : over && 'v' in over ? over.v
            : comp ? comp[dr] : readCell(s.data[col.id], dr)
        const look = pickLook(over as Record<string, unknown> | undefined)
        line.push({ r: dr, c: ci, v, format: (dressOfColumn(col, v).format as string | undefined) ?? null, ...(f !== undefined ? { f } : {}), look: look ?? {} })
      }
      rows.push(line)
    }
    clip = { kind: 'table', rows, ...(cut ? { cut: true } : {}) }
  }

  /**
   * Copy and Cut FROM A MENU — the same two steps the ⌘C keydown takes, in the
   * same order, because they are the same command reached with a mouse.
   *
   * `rememberClip` FIRST, and that ordering is the whole of it: a cut clears
   * the selection, so a snapshot taken after the grid has run is a rectangle of
   * blanks. That is why the keydown handler above calls it before `handleKey`,
   * and why this function exists rather than the menu calling `grid` directly.
   */
  function doCopy(cut: boolean): void {
    rememberClip(cut)
    grid.copyToClipboard(cut)
  }

  /**
   * Paste FROM A MENU.
   *
   * ⌘V never reaches this: the browser delivers a `paste` EVENT carrying the
   * data, and the listener below handles it. A menu item has no such event, so
   * it has to ASK for the clipboard — and `readText()` is permission-gated and
   * is refused outright in some embeddings. So there are two answers and the
   * reader gets whichever is true:
   *
   *   • the system clipboard, when the browser hands it over. Same text, same
   *     `pasteTsv`, same result as ⌘V.
   *   • dash's OWN last copy, when it does not. That is the clip Paste Special
   *     already pastes from, so a refused permission costs formulas-and-formats
   *     fidelity nothing; what it costs is content copied from ANOTHER
   *     application, which dash never saw.
   *
   * And when neither exists it says so, rather than looking broken.
   */
  async function doPaste(): Promise<void> {
    if (store.readOnly) return
    let text: string | null = null
    try {
      text = (await navigator.clipboard?.readText()) ?? null
    } catch {
      text = null                              // denied, or no clipboard at all
    }
    if (text) { grid.pasteTsv(text); return }
    // (what was copied here goes in as ⌘V would put it: with its notes, and out of where it was cut)
    const own = grid.ownClip()
    if (own !== null && (text === null || own === '')) { grid.pasteTsv(own); return }
    if (clip) { runPasteSpecial('all', false); return }
    showFindings(findingsEl, [{
      message: t('There is nothing to paste. This browser will not hand a menu the system clipboard, so ⌘V pastes what a menu cannot reach.'),
    }])
  }

  /**
   * The menu's English, as LITERALS inside t().
   *
   * pastespecial.ts returns ids and refusal CODES and no prose, because the
   * i18n sweep reads t()'s argument out of the source: a sentence reached
   * through a variable is invisible to it and ships untranslated in all seven
   * locales. So the words live at the call site, where the extractor can see
   * them, and the pure module keeps the decision.
   */
  const pasteLabel = (i: PasteSpecialItem): string =>
    i.id === 'values' ? t('Values only')
      : i.id === 'formulas' ? t('Formulas')
        : i.id === 'formats' ? t('Formats only')
          : i.id === 'transpose' ? t('Transpose')
            : t('Values only, transposed')

  const refusalText = (why: PasteRefusal | undefined): string =>
    why === 'transpose-typed-columns'
      ? t('A dataset’s columns each have one type, so a transposed row of mixed types could only land as text. Transpose works on a spreadsheet sheet; on a dataset, use Pivot or Unpivot.')
      : ''

  /** The menu. What is available on this kind of sheet is pastespecial.ts's answer. */
  function openPasteSpecial(x?: number, y?: number): void {
    if (store.readOnly) return
    if (!clip) {
      showFindings(findingsEl, [{
        message: t('Copy something first — paste special pastes what dash last copied.'),
      }])
      return
    }
    const items = pasteSpecialItems(grid.isCanvas ? 'canvas' : 'table')
    const cur = grid.sel.cursor
    const anchor = document.querySelector<HTMLElement>(
      `.dg-row[data-row="${cur.row}"] .dg-cell[data-ci="${cur.col}"]`)
    const box = anchor?.getBoundingClientRect()
    const el = popover(x ?? box?.right ?? 120, y ?? box?.bottom ?? 120, items.map((i) =>
      `<button data-a="${i.id}"${i.enabled ? '' : ` disabled title="${esc(refusalText(i.why))}"`}>` +
      `${esc(pasteLabel(i))}</button>`).join(''))
    el.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
      b.onclick = () => {
        const item = items.find((i) => i.id === b.dataset.a)
        el.remove()
        if (!item) return
        // A DISABLED ITEM STILL EXPLAINS ITSELF. Removing the row would leave
        // the reader hunting for a command that is simply not possible here;
        // greying it and saying why is the same choice tabs.ts makes for the
        // toolbar (`actionReason`).
        if (!item.enabled) {
          showFindings(findingsEl, [{ message: refusalText(item.why) }])
          return
        }
        runPasteSpecial(item.what, item.transpose)
      }
    })
  }

  function runPasteSpecial(what: PasteWhat, transpose: boolean): void {
    if (!clip || store.readOnly) return
    const plan = planPasteSpecial(clip, { what, transpose })
    if (plan.refusal) {
      showFindings(findingsEl, [{ message: refusalText(plan.refusal) }])
      return
    }
    const cur = grid.sel.cursor
    const cv = grid.canvas
    const notes: Notice[] = []
    let patches: Patch[]
    if (cv) {
      patches = canvasPastePatches({
        sheetId: cv.id,
        cellAt: (r, c) => cv.cells[canvasKey(r, c)],
        maxRows: CANVAS_MAX_ROWS,
        maxCols: CANVAS_MAX_COLS,
      }, cur.row, cur.col, plan)
    } else {
      let s: TableSheet
      try { s = grid.sheet } catch { return }
      const vis = shownCols(s)
      const order = store.order[s.id]
      const w = tablePastePatches({
        sheetId: s.id,
        colAt: (dc) => {
          const c = vis[cur.col + dc]
          return c
            ? {
              id: c.id, type: c.type, formula: c.formula, parsed: c.parsed,
              index: s.columns.findIndex((x) => x.id === c.id),
            }
            : null
        },
        ridAt: (dr) => ridAt(s, order, cur.row + dr),
        rowOf: (rid) => rowOfRid(s, rid),
        overrideAt: (k) => s.cells?.[k],
      }, plan)
      patches = w.patches
      for (const x of w.texts) notes.push({ message: keptAsText(s.columns.find((c) => c.id === x.col)?.name ?? '', x.type, x.n) })
      if (w.skipped) {
        notes.push({
          message: t('{n} cell(s) had nowhere to land and were not pasted.')
            .replace('{n}', String(w.skipped)),
        })
      }
    }
    if (!patches.length) {
      showFindings(findingsEl, notes.length ? notes : [{ message: t('Nothing was pasted.') }])
      return
    }
    // Inside a placed table the paste goes to the TABLE, as the grid's own
    // paste does; a formats-only paste is not taken there at all.
    if (cv) patches = grid.routeCanvasPatches(patches, what === 'formats' ? 'look' : 'content')
    if (!patches.length) {
      showFindings(findingsEl, [{ message: t('Nothing was pasted.') }])
      return
    }
    // ONE commit, so one ⌘Z puts the whole paste back.
    const hidden = grid.hiddenNote(patches), more = cv && what !== 'formats' ? grid.growing(patches) : { patches, done: () => {} }
    // (what points at cells that were cut goes along, as with ⌘V)
    const move = plan.cut && !transpose && what !== 'formats' ? grid.moveTo(cur.row, cur.col) : null, n = store.revision
    if (move && grid.noPlace(cur.row, cur.col)) return
    store.commit(move ? [...more.patches.map((p) => (p.op === 'setCanvasCells' && p.sheet === move.to ? { ...p, moved: move, cells: movedCells(store.doc, move, p.cells) } : p)), ...pivotsMoved(store.doc, move.from, { top: move.rows[0][0], bottom: move.rows.at(-1)![1], left: move.cols[0][0], right: move.cols[0][1] }, { sheet: move.to, row: cur.row, col: cur.col }), ...planMove(store.doc, move)] : more.patches)
    if (move && store.revision !== n) grid.cutPasted(cur.row, cur.col)
    more.done()
    if (hidden) notes.push({ message: hidden })
    if (plan.dropped) {
      notes.unshift({
        message: t('{n} cell(s) held an error, not a value, and pasted blank.')
          .replace('{n}', String(plan.dropped)),
      })
    }
    if (notes.length) showFindings(findingsEl, notes)
  }

  /**
   * Text to Columns.
   *
   * ONE COLUMN AT A TIME, which is Excel's rule and is not arbitrary: the
   * output width is read from the data, so two source columns would spill into
   * each other by a distance neither of them chose.
   *
   * On a DATASET the whole column is split, not the selected rows — a column is
   * a column, and half a split column would be a column with two meanings in
   * it. On a SPREADSHEET the selection IS the extent, because there is no
   * column to mean anything.
   */
  /**
   * The grid as Text to Columns reads it: inside a placed table, the value the
   * TABLE shows in the selected column, never the grid cell hidden under it.
   */
  function shownColumn(cv: CanvasSheet, b: { top: number; bottom: number; left: number }): CanvasSheet {
    const seen: CanvasSheet = { ...cv, cells: { ...cv.cells } }, hid = filteredOut(cv)
    for (let r = b.top; r <= b.bottom; r++) {
      if (runAt(hid, r)) { delete seen.cells[canvasKey(r, b.left)]; continue } // (what a filter hides is left alone)
      if (!grid.placedAt(r, b.left)) continue
      const v = grid.shownAt(r, b.left)
      const key = canvasKey(r, b.left)
      if (v == null || v === '') delete seen.cells[key]
      else seen.cells[key] = { v: v as never }
    }
    return seen
  }

  async function textToColumns(): Promise<void> {
    if (store.readOnly) return
    const b = grid.sel.bounds()
    if (b.left !== b.right) {
      showFindings(findingsEl, [{
        message: t('Text to Columns splits one column. Select cells in a single column.'),
      }])
      return
    }
    const cv = grid.canvas
    let sheet: TableSheet | null = null
    let col: Column | undefined
    if (!cv) {
      try { sheet = grid.sheet } catch { return }
      col = shownCols(sheet)[b.left]
      if (!col) return
      if (col.formula) {
        showFindings(findingsEl, [{
          message: t('A computed column is defined by its formula; there is nothing stored in it to split.'),
        }])
        return
      }
    }
    const got = await askForm({
      title: t('Split into columns'),
      fields: [
        { key: 'by', label: t('Split on'), value: ',', mono: true, placeholder: t('e.g. , or ; or a space') },
        { key: 'widths', label: t('…or cut at character positions'), value: '', mono: true, placeholder: t('e.g. 3, 8, 12') },
      ],
      hint: cv
        ? t('Quoted fields stay whole. The first field replaces the cell you split; the rest spill to the right.')
        : t('Quoted fields stay whole. The whole column is split, and the column you split is kept.'),
      submit: t('Split'),
      check: (v) => (v.by === '' && v.widths.trim() === ''
        ? t('Give a delimiter, or the character positions to cut at.')
        : null),
    })
    if (!got) return
    const widths = got.widths.split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0)
    const spec: SplitSpec = widths.length ? { widths } : { by: got.by }

    if (cv) {
      // what the reader SEES is split, and a placed table's part goes to it
      const out = planCanvasSplit(shownColumn(cv, b), { top: b.top, bottom: b.bottom, col: b.left }, spec, canvasKey)
      out.patches = grid.routeCanvasPatches(out.patches)
      if (out.refusal || !out.patches.length) {
        showFindings(findingsEl, [{ message: t('Nothing was split.') }])
        return
      }
      const hidden = grid.hiddenNote(out.patches)
      // EXCEL WARNS, AND SO DOES THIS. A split's width comes out of the data,
      // so the author cannot see how far right it will reach before it goes.
      if (out.overwrites && !window.confirm(
        t('This split writes over {n} cell(s) that already hold something. Replace them?')
          .replace('{n}', String(out.overwrites)))) return
      store.commit(out.patches)
      const said = [...(hidden ? [{ message: hidden }] : []), ...out.findings.map((f) => ({ message: f.message }))]
      if (said.length) showFindings(findingsEl, said)
      return
    }
    if (!sheet || !col) return
    const out = planTableSplit(sheet, col.id, spec)
    if (out.refusal || !out.patches.length) {
      showFindings(findingsEl, [{ message: t('Nothing was split.') }])
      return
    }
    if (out.collisions.length && !window.confirm(
      t('This split writes over the existing columns {cols}. Replace them?', { cols: out.collisions.join(', ') }))) return
    store.commit(out.patches)
    showFindings(findingsEl, [
      {
        message: t('“{col}” split into {n} new column(s).', { n: String(out.into.length), col: col.name }),
      },
      ...out.findings.map((f) => ({ message: f.message })),
    ])
  }

  app.querySelector('[data-act="flashfill"]')!.addEventListener('click', () => flashFill())

  /**
   * Flash Fill — Excel's ⌘E.
   *
   * The ACTIVE CELL's column is the target. On a SPREADSHEET the region and
   * the sources come from around it (flashfill.ts, Excel's current region);
   * on a DATASET the whole column fills from the other columns. Either way it
   * is ONE commit, so one ⌘Z takes the whole fill back, and a target cell that
   * already holds anything is never written (Excel's rule).
   */
  function flashFill(): void {
    if (store.readOnly) return
    const cur = grid.sel.cursor
    const cv = grid.canvas
    let out
    if (cv) {
      out = planCanvasFlashFill(cv, { row: cur.row, col: cur.col },
        (r, c) => grid.shownValue(r, c), canvasKey, { rows: CANVAS_MAX_ROWS, cols: CANVAS_MAX_COLS })
    } else {
      let sheet: TableSheet
      try { sheet = grid.sheet } catch { return }
      const col = shownCols(sheet)[cur.col]
      if (!col) return
      out = planTableFlashFill(sheet, col.id, (text, type) => coerceForColumn(text, type as Column['type']))
    }
    if (!out.patches.length) {
      showFindings(findingsEl, [{
        message: out.refusal === 'no-example' || out.refusal === 'no-source'
          ? t('Flash Fill needs an example: type the result you want in a cell beside your data, then press ⌘E.')
          : out.refusal === 'computed-column'
            ? t('A computed column is defined by its formula; Flash Fill writes values.')
            : out.refusal === 'nothing-to-fill'
              ? t('Flash Fill found no empty cells to fill.')
              : t('Flash Fill didn’t find a pattern. Type one or two more examples and press ⌘E again.'),
      }])
      return
    }
    // Never into a table placed on this grid: the plan read the grid's cells,
    // not the table's, and a table fills from its own columns.
    const patches = cv ? grid.routeCanvasPatches(out.patches, 'look') : out.patches
    if (!patches.length) { showFindings(findingsEl, [{ message: t('Flash Fill found no empty cells to fill.') }]); return }
    const hidden = grid.hiddenNote(patches)
    const was = store.revision
    store.commit(patches)
    if (store.revision === was) return // refused (protection), and it said so
    if (hidden) showFindings(findingsEl, [{ message: hidden }])
    // what was written, not what was planned: cells under a table were dropped
    const n = patches.reduce((k, p) => k + (p.op === 'setCanvasCells' ? Object.keys(p.cells).length : p.op === 'setCells' ? p.rids.length : 0), 0)
    toast(t('Flash Fill changed {n} cells', { n }))
  }

  document.addEventListener('paste', (e) => {
    if ((e.target as HTMLElement)?.isContentEditable) return
    const target = e.target as HTMLElement | null
    // (the formula bar is a textarea, and what is pasted there is for it)
    if (target && /^(?:INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
    const text = e.clipboardData?.getData('text/plain')
    if (!text && !grid.clipIsNote()) return
    e.preventDefault()
    // INTO THE CELLS, at the cursor — the gesture every spreadsheet has.
    // This used to route every pasted block into the CSV importer, so ⌘V
    // created a whole new sheet instead of filling the selection, and
    // `grid.pasteTsv` sat there with no callers at all. Importing a file is
    // what the Import button is for; ⌘V is paste.
    grid.pasteTsv(text ?? '')
  })

  async function doSave(): Promise<void> {
    if (store.readOnly) return
    // Budget check before every write that grows the document. Not a refusal:
    // the user is told what will actually break, in this browser, and decides.
    const bytes = docBytes(store.doc)
    const budget = docBudget(canWriteInPlace())
    if (bytes > budget) {
      const mb = (bytes / 1024 / 1024).toFixed(1)
      const how = canWriteInPlace()
        ? t('Saving will take a moment.')
        : t('This browser has no in-place save, so every save downloads the whole file.')
      if (!window.confirm(`${t('This workbook is {mb} MB.').replace('{mb}', mb)} ${how} ${t('Save anyway?')}`)) return
    }
    // EVERY OUTCOME SAYS SOMETHING, and two of them used to say nothing at all.
    //
    // `saveFile` has four results and can also throw, and this handled two of
    // them. `saved-as` — the FIRST save of a new workbook, the most common save
    // anyone ever performs — fell through the check, so the file was written
    // and the unsaved dot stayed lit, telling the author their work was not
    // saved when it was.
    //
    // The silence was worse than the dot. On a browser with no File System
    // Access API (Firefox, Safari, iOS) a save is a DOWNLOAD: a fresh copy
    // lands in Downloads and the file the author has open is left stale. Same
    // keystroke, same dot going out, completely different outcome — and nothing
    // on screen distinguished them. That is how someone keeps editing a file
    // that is no longer the one their work is in.
    //
    // A throw was invisible too: an unhandled rejection in the console of an
    // app the user is not looking at the console of. A revoked permission, a
    // deleted file and a full disk all arrive this way.
    if (saving.superseded) {
      toast(t('This file was updated. Reload to run the new version before saving again.'))
      return
    }
    // What was left out when the file was opened would be gone from it. (Where a save is a download the file stays as it is.)
    const asks = (): boolean => saving.ask && saving.fresh === undefined && canWriteInPlace()
    if (asks()) { askWhere(); return }
    // Through the queue (saving.ts): the snapshot is what is written, and the
    // dot goes out only if it is still what is on screen when the write lands.
    // `adopt` — these bytes ARE the file now, so write-back must not rewrite
    // them, and a manual save through the same handle clears any standing
    // "automatic saving failed" warning — happens for an in-place write ONLY.
    // A DOWNLOAD wrote a copy to Downloads and left the open file stale, so
    // adopting it would tell the next cycle the file is current when it is the
    // one thing that is not.
    const out = await saveRevision(store, (snap): Promise<'asks' | Awaited<ReturnType<typeof saveFile>>> => (asks() ? Promise.resolve('asks') : saving.fresh === undefined ? saveFile(snap) : saveFresh(store, snap)), // (once more: it may have waited)
      (r) => r === 'saved' || r === 'saved-as' ? 'open-file' : r === 'downloaded' ? 'download' : 'nowhere',
      ack)
    if (out.kind === 'failed') {
      const err = out.error
      toast(t('Save failed — {why}', { why: err instanceof Error ? err.message : String(err) }))
      return
    }
    if (out.kind === 'superseded') {
      toast(t('This file was updated. Reload to run the new version before saving again.'))
      return
    }
    if (out.kind !== 'done') return
    const r = out.value
    if (r === 'asks') { askWhere(); return }
    if (r === 'cancelled') return          // they closed the picker; they know
    const name = currentFileName()
    if (r === 'downloaded') {
      toast(t('This browser cannot write files in place, so a copy was saved to your Downloads. The file open here is unchanged.'))
    } else if (r === 'saved-as' && name) {
      toast(t('Saved to {name}', { name }))
    } else {
      toast(t('Saved'))
    }
  }

  /** Save, of a workbook that was changed when it was read: a copy, or over the file. */
  function askWhere(): void {
    const d = openDialog(t('Save')), copy = d.button(t('Save a copy…'), () => {
      d.close()
      void saveRevision(store, (snap) => saveFile(snap, true), copyLanding, ack).then((out) => {
        if (out.kind === 'failed') toast(t('Save failed — {why}', { why: out.error instanceof Error ? out.error.message : String(out.error) }))
        else if (out.kind === 'done' && out.value !== 'cancelled') toast(t('Copy saved — you are still editing the original'))
      })
    })
    d.card.append(d.h(t('Save')), d.note(t('Something in this file was damaged and was left out or changed when it was opened. The file itself still has it. If you write over the file, it is gone.')),
      d.actions(copy, d.button(t('Write over the file'), () => { d.close(); saving.ask = false; void doSave() }), d.button(t('Cancel'), d.close)))
    d.mount()
    copy.focus()
  }

  /** What is being typed, in a cell, the bar or a note, is part of the workbook: entered, or (true) a reason to ask before it goes. */
  function typing(): boolean { return !store.readOnly && (!(document.activeElement !== fxEl || fxEnter()) || !grid.leaveCell() || !cellNotes.leave()) }
  window.addEventListener('beforeunload', (e) => {
    // (what is being typed is part of it: entered, or a reason to ask)
    const open = typing()
    if ((dirty || open) && !store.readOnly) { e.preventDefault(); e.returnValue = '' }
  })

  // --- the scripting/agent surface
  ;(window as unknown as Record<string, unknown>).bento = {
    /** edits and values of states that were not valid, and were left out (sync/origin.ts) */
    get leftOut() { return notValid.count },
    format: doc.format,
    get doc() { return store.doc },
    serialize: () => serializeFile(fileCopy(store)),
    serializeAuto: () => serializeAuto(fileCopy(store)),
    undo: () => store.undo(),
    redo: () => store.redo(),
    /** patch the workbook — the same objects the store, undo and future ops use */
    commit: (p: unknown) => { store.commit(p as never) },
    importCsv: (text: string, name?: string) => applyImport(store, findingsEl, grid, text, name ?? 'pasted'),
    loadDoc: (json: string): boolean => {
      // `replaceDoc` does NOT check `store.readOnly` — it is the load path, not
      // an edit path — so every caller defends the frozen workbook itself
      // (about.ts `replaceWorkbook`, recovery.ts `swapWorkbook`). This is the
      // same door with no dialog in front of it: an agent harness holding a
      // workbook frozen by an unknown policy would otherwise write to it
      // through the scripting API, which is the one route with no user at all
      // to notice.
      if (refuseWrite(findingsEl, store)) return false
      const r = parseDoc(json)
      if (!r.ok || r.frozen) return false
      // Validate and REPORT, never refuse. The document is the user's data,
      // and refusing to load a workbook whose columns disagree loses more than
      // loading it and saying so.
      const v = validateDoc(r.doc)
      ensureDrawable(r.doc)
      // The same workbook handed back without its keys (they are left out of
      // "Copy document JSON"): the room is this file's and stays, as in About.
      if (!r.doc.collab && r.doc.docId === store.doc.docId && store.doc.collab) r.doc.collab = store.doc.collab
      store.replaceDoc(r.doc)
      showFindings(findingsEl, [...damaged(), ...v.findings.filter((f) => f.severity === 'fatal')] as never)
      return true
    },
    /** Check a workbook against itself — findings, never a refusal. */
    validate: (json?: string) => {
      if (json === undefined) return validateDoc(store.doc)
      const r = parseDoc(json)
      return r.ok ? validateDoc(r.doc) : {
        ok: false,
        counts: { fatal: 1, repairable: 0, suspicious: 0 },
        findings: [{ code: `parse-${r.err}`, severity: 'fatal' as const, message: r.err }],
      }
    },
    comments: () => flatComments(store.doc),
    /**
     * Ask the workbook a question.
     *
     * Compiles to `Step[]` and runs them, so the answer is a FRAME over the
     * same columns rather than a copy — and `steps` is the pipeline you could
     * paste into a sheet to make the answer live. That is the whole reason this
     * is a compiler and not an embedded database: a query result that is a copy
     * is wrong the moment anybody edits a cell.
     */
    sql: (text: string, opts?: { rows?: number }) => {
      const r = runSql(text, { doc: liveDoc(store.doc, store.revision) })
      showFindings(findingsEl, r.issues.filter((i) => i.severity === 'fatal') as never)
      return {
        ok: r.ok,
        issues: r.issues,
        steps: r.compiled.frames.map((f) => ({ name: f.name, from: f.from, steps: f.steps, select: f.select })),
        columns: r.frame ? r.frame.columns.map((c) => ({ id: c.id, name: c.name })) : [],
        n: r.frame ? r.frame.n : 0,
        rows: r.frame ? sqlRows(r.frame, opts?.rows ?? 100) : [],
      }
    },
    // Matches slides: 'x-pseudo' audits unswept strings without a reload, and a
    // harness can read the locale it is about to be judged in.
    i18n: i18nApi,
    addComment: () => remark(),
    /**
     * MERGED CELLS on the open spreadsheet sheet (merge.ts). `ref` selects an
     * A1 range first (else the current selection is used). When values would
     * be discarded the reader is asked, unless `discard` answers for them:
     * true merges anyway, false refuses. Answers whether anything changed.
     */
    merge: (mode: 'center' | 'across' | 'cells' = 'center', ref?: string, discard?: boolean): boolean => {
      if (ref !== undefined && !grid.selectRef(ref)) return false
      return grid.mergeSelection(mode, discard === undefined ? undefined : () => discard)
    },
    unmerge: (ref?: string): boolean => {
      if (ref !== undefined && !grid.selectRef(ref)) return false
      return grid.unmergeSelection()
    },
    merges: (): string[] => grid.merges(),
    /** Place a new table on a grid: `{ on?, at?: 'C3', name?, columns?, rows?, totals?, data? }`. */
    placeTable: (args?: PlaceTableArgs) => placeTable(store, grid, args),
    /** Format as table: `{ range?: 'A1:C4', header?: boolean, freeze?: boolean }` (default the selection, header guessed; `freeze` agrees to formulas a table cannot keep becoming values). */
    formatAsTable: (args?: { range?: string; header?: boolean; freeze?: boolean }) => scriptFormatAsTable(store, grid, args),
    /** Convert to range: the table's name or id. */
    convertToRange: (table: string) => commitConvertToRange(store, table),
    /** the Comments panel: every thread in the workbook, filterable */
    commentsPanel: () => comments.togglePanel(),
    editNote: () => cellNotes.edit(),
    stats: () => ({ rows: rowCount(store.doc), bytes: docBytes(store.doc), budget: docBudget(canWriteInPlace()) }),
  }
}

// --- import -----------------------------------------------------------------

async function pickCsv(store: Store, host: HTMLElement, grid: Grid): Promise<void> {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.csv,.tsv,.txt,text/csv,text/plain'
  input.addEventListener('change', () => {
    const f = input.files?.[0]
    if (!f) return
    void f.text().then((text) => applyImport(store, host, grid, text, f.name))
  })
  input.click()
}

/**
 * Refuse a write to a locked workbook, and SAY SO.
 *
 * `store.commit` already no-ops when `readOnly` is set, which is enough to keep
 * the document intact but not enough to be honest: a file picker that opens, a
 * file that reads, and then nothing at all on screen reads as a bug in the
 * import, and the next thing the user does is try a different file. Worse, the
 * xlsx path never went through `commit` — it pushed onto `store.doc.sheets` and
 * called `replaceDoc`, which walks straight past the lock.
 */
function refuseWrite(host: HTMLElement, store: Store): boolean {
  if (!store.readOnly) return false
  showFindings(host, [{ message: t('This workbook is open read-only, so nothing can be written into it. Save a copy first.') }] as never)
  return true
}

function applyImport(store: Store, host: HTMLElement, grid: Grid, text: string, source: string): void {
  if (refuseWrite(host, store)) return
  const sheetId = `sheet-${Math.floor(Date.now() % 1e8).toString(36)}`
  const r = importDelimited(text, {
    name: source.replace(/\.[a-z]+$/i, '') || 'Imported',
    sheetId,
    source,
    at: new Date().toISOString(),
  })
  store.commit(importPatches(store.doc, [r.sheet]))
  grid.setSheet(sheetId)
  showFindings(host, r.findings)
}

/**
 * One line in the banner. Import findings and boot notices share a surface
 * because they answer the same question — "what did opening this file decide
 * on my behalf?" — so they get one type rather than one borrowed from import.
 */
interface Notice { message: string; action?: { label: string; run: () => void }; actions?: Array<{ label: string; run: () => void; /** of one that is there until it is seen: it stays */ stays?: true }> }

/** …of one kind, in one notice: what it says is made of all that has been lost in that way since it was seen */
interface Told { kind: string; lost: unknown[]; make: (lost: never[]) => Notice }
function tell<T>(host: HTMLElement, kind: string, lost: T[], make: (lost: T[]) => Notice): void {
  const l = untilSeen.get(host) ?? [], had = l.find((x) => x.kind === kind)
  if (had) had.lost.push(...lost); else l.push({ kind, lost: [...lost], make: make as Told['make'] })
  untilSeen.set(host, l)
  showFindings(host, [])
}
/** …looked at again: what it was about may be settled by now (`still` leaves it out, or changes it) */
function retell(host: HTMLElement, kind: string, still: (lost: unknown[]) => unknown[] | null): void {
  const l = untilSeen.get(host) ?? [], x = l.find((y) => y.kind === kind), left = x && still(x.lost)
  if (!x || !left) return
  x.lost = left; untilSeen.set(host, left.length ? l : l.filter((y) => y !== x)); showFindings(host, [])
}
function showFindings(host: HTMLElement, given: Notice[]): void {
  delete host.dataset.of
  const seen = (x: Told): void => { untilSeen.set(host, (untilSeen.get(host) ?? []).filter((y) => y !== x)); showFindings(host, []) }
  const kept = (untilSeen.get(host) ?? []).map((x): Notice => { const n = x.make(x.lost as never[]); return { ...n, action: undefined, actions: [...(n.actions ?? []).map((a) => ({ ...a, run: () => { if (!a.stays) seen(x); a.run() } })), { label: t('OK'), run: () => seen(x) }] } }), findings = [...kept, ...given]
  if (!findings.length) { host.hidden = true; host.innerHTML = ''; return }
  host.hidden = false
  host.innerHTML = findings.map((f) =>
    `<div class="dx-f"><span class="dx-dot">●</span><span>${esc(f.message)}</span>${(f.actions ?? (f.action ? [f.action] : [])).map((a) => `<button class="dx-btn dx-f-act">${esc(a.label)}</button>`).join('')}</div>`).join('')
  const acts = findings.flatMap((f) => f.actions ?? (f.action ? [f.action] : []))
  host.querySelectorAll<HTMLElement>('.dx-f-act').forEach((b, i) => b.addEventListener('click', () => { showFindings(host, []); acts[i].run() }))
}

/** The correctable half of the type row: import guesses, you settle it. */
/**
 * Pick a column's type.
 *
 * A POPOVER, not `window.prompt`. Import refuses to guess a type it cannot
 * decide and says so, and that refusal is only honest if fixing it is one
 * click — which it was not when the click opened a native dialog asking the
 * reader to type the NUMBER of the type they wanted from a list.
 */
/** `sheet` is the one the chip is on: a query result's columns keep their source's
 *  ids, so finding the sheet by column id retyped the SOURCE. */
function retype(store: Store, sheet: TableSheet, col: Column, x: number, y: number): void {
  const types: ColumnType[] = ['text', 'number', 'money', 'percent', 'date', 'bool']
  const el = popover(x, y, types.map((tp) =>
    `<button data-t="${tp}"${tp === col.type ? ' class="dx-pop-on"' : ''}>` +
    `${esc(t(TYPE_LABEL[tp]))}${tp === col.type ? ' ✓' : ''}</button>`).join(''))
  el.querySelectorAll<HTMLElement>('button').forEach((b) => {
    b.onclick = () => {
      const next = b.dataset.t as ColumnType
      el.remove()
      if (next === col.type) return
      // Through the shared helper, like the panel's dropdown: a type change can
      // be refused, and this menu closes itself before the commit — so without
      // a report the reader picks a type, the menu vanishes, and nothing at all
      // happens or explains why.
      setColumnType(store, sheet.id, col.id, next, toast, readAs)
    }
  })
  // …and the field kinds (link, lookup, rollup, rating…) under them, AFTER the
  // loop above so its handler does not claim these buttons too
  if (!isDerived(sheet as Sheet)) appendKindItems(el, store, sheet.id, col.id, x, y, toast)
}

// --- export -----------------------------------------------------------------

/**
 * The sheet on screen, as a CSV.
 *
 * THE SHEET IS PASSED IN, and that is the whole fix. This used to be
 * `sheets.find(kind === 'table')` — the FIRST dataset in the workbook, not the
 * one the reader is looking at. With one sheet it was indistinguishable from
 * correct; with tabs, "Download this sheet as CSV" on sheet four wrote sheet
 * one, under sheet four's name, with no indication at all. On a spreadsheet tab
 * it wrote a dataset the reader might not even have open. docs/dash-sheet-kinds
 * calls this defect out by name.
 */
function exportCsv(store: Store, sheet: TableSheet): void {
  const blob = new Blob([csvOf(store.doc, sheet)], { type: 'text/csv' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${suggestedFileName(store.doc).replace(/\.bento\.html$/, '')}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

// A FUNCTION DECLARATION, and it has to stay one. The boot dispatcher above
// calls boot() during module evaluation — i.e. before this line runs — so as a
// `const esc = …` arrow this sat in the temporal dead zone for the entire
// first paint. Nothing noticed while only refuse() used it; the moment the top
// bar did, every load died on "Cannot access 'esc' before initialization" with
// the splash still up and nothing in the console (the boot try/catch swallows
// it into the dark card). A declaration hoists, so the landmine is gone.
function esc(s: string): string {
  // quotes too: this also fills attributes (`title="…"`)
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

// referenced so the budget constants are not tree-shaken out of the bundle,
// and so a reader of this file sees both halves of the rule in one place
void DOC_BUDGET_FSA
void DOC_BUDGET_DOWNLOAD

// --- keyboard regions -------------------------------------------------------

/** The keys a focused button, link or tab answers itself (see the grid's
 *  document listener, which leaves these alone off the grid). */
const CONTROL_KEYS = new Set([
  'Enter', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown',
])

const TABBABLE = 'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), ' +
  'textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'

/**
 * Move focus to the next (or previous) region: top bar, formula bar, grid,
 * properties panel, sheet tabs. A region that is hidden or empty is skipped;
 * the grid is entered through `focusGrid`, which lands on the cursor cell.
 */
function focusRegion(app: HTMLElement, grid: Grid, dir: 1 | -1): void {
  const visible = (el: Element): boolean => {
    const r = (el as HTMLElement).getBoundingClientRect()
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'
  }
  const first = (sel: string) => (): boolean => {
    // document-wide: the sheet tabs and the panel mount beside the app root
    const host = (app.querySelector<HTMLElement>(sel) ?? document.querySelector<HTMLElement>(sel))
    if (!host) return false
    const el = [host, ...host.querySelectorAll<HTMLElement>(TABBABLE)].find((x) => x.matches(TABBABLE) && visible(x))
    if (!el) return false
    el.focus()
    return true
  }
  const regions: Array<{ sel: string; go: () => boolean }> = [
    { sel: '.dx-bar', go: first('.dx-bar') },
    { sel: '.dx-formula', go: first('.dx-formula') },
    { sel: '.dg-scroll', go: () => { grid.focusGrid(); return true } },
    { sel: '.dp-panel', go: first('.dp-panel') },
    { sel: '.dx-tabs', go: () => first('.dx-tabs .dx-tab.active')() || first('.dx-tabs')() },
  ]
  const at = document.activeElement
  let i = regions.findIndex((r) => !!at?.closest(r.sel))
  if (i < 0) i = dir > 0 ? -1 : 0
  for (let step = 1; step <= regions.length; step++) {
    const r = regions[(i + dir * step + regions.length * 2) % regions.length]
    if (r.go()) return
  }
}

// --- formulas ---------------------------------------------------------------

/**
 * Add a computed column. One expression for the whole column, so inserting a
 * row changes nothing and there is no range to fall out of date.
 */
/**
 * Check a formula against the sheet it will live on, as it is typed.
 *
 * TWO questions, in this order. Is it a formula at all — `formulaSyntax` reads
 * it strictly, where evaluation is lenient on purpose (a column must produce a
 * value on every row), so `Value * 2 +` is refused here instead of filling the
 * column with #VALUE!. Then does every name it uses exist — `dependencies`
 * catches a misspelt column, which is the mistake people actually make and the
 * one a native prompt could never have reported.
 */
function formulaProblem(sheet: TableSheet, expr: string): string | null {
  if (!expr.trim()) return null                       // empty clears the formula
  const bad = formulaSyntax(expr)
  if (bad) return syntaxMessage(bad)
  // Names AND ids: the evaluator resolves both, and the starter's own Weighted
  // column is written against ids (`value * prob`) — checking names alone
  // refused the product's example the moment anyone opened it to edit.
  const known = columnWords(sheet.columns)
  const fns = new Set(FUNCTIONS)
  const unknown = dependencies(expr).filter((d) => !known.has(d.toLowerCase()) && !fns.has(d.toUpperCase()))
  if (!unknown.length) return null
  return t('No column called {name} on this sheet.', { name: `“${unknown[0]}”` })
}

/** What a syntax problem says to the person typing — their words, not the parser's. */
function syntaxMessage(p: FormulaSyntaxProblem): string {
  switch (p.kind) {
    case 'leading-equals': return t('Leave out the “=” at the start — this box holds a formula already.')
    case 'char': return p.ch === '%'
      ? t('Write a percentage as a number here: 15% is 0.15.')
      : t('“{ch}” can’t be used in a formula.', { ch: p.ch })
    case 'string': return t('A piece of quoted text is missing its closing quote (").')
    case 'bracket': return t('A [column name] is missing its closing ].')
    case 'operand': return t('Something has to follow “{op}”.', { op: p.after })
    case 'operand-before': return t('Something has to come before “{op}”.', { op: p.op })
    case 'open': return t('A “(” is never closed — add a “)”.')
    case 'close': return t('There is a “)” with no “(” before it.')
    case 'unexpected': return t('“{text}” can’t follow what comes before it — is an operator or a comma missing?', { text: p.text })
    case 'arg': return t('One of the values given to {fn} is empty.', { fn: p.fn })
    case 'empty-parens': return t('There is nothing inside “( )”.')
    case 'function': return t('There is no function called {name} — the list below shows the ones you can use.', { name: p.name })
    case 'sheet': return t('“{sheet}” is another sheet. A formula column can only use the columns of its own sheet.', { sheet: p.sheet })
  }
}

/** The formula dialog's reference list, on the first (formula) field. */
const formulaExtra = (sheet: TableSheet) =>
  (inputs: Record<string, HTMLInputElement | HTMLSelectElement>, revalidate: () => void) =>
    // `expr` is a text field (it has no options), never a select
    functionPicker(inputs.expr as HTMLInputElement, sheet.columns.map((c) => c.name), FUNCTIONS, revalidate)

async function addFormula(store: Store, sheet: TableSheet): Promise<void> {
  // The old default was literally `Value * Probability` — the starter
  // workbook's own column names, prefilled into every workbook in the world.
  // On any other sheet it is a formula referring to two columns that do not
  // exist, presented as the example to follow.
  const nums = sheet.columns.filter((c) => c.type === 'number' || c.type === 'money' || c.type === 'percent')
  const example = nums.length >= 2 ? `${nums[0].name} * ${nums[1].name}` : nums.length === 1 ? `${nums[0].name} * 2` : ''
  const then = asNamed(sheet)
  const got = await askForm({
    title: t('New formula column'),
    fields: [
      { key: 'expr', label: t('Formula'), value: example, mono: true, placeholder: t('e.g. Price * Quantity') },
      { key: 'name', label: t('Column name'), value: t('Computed') },
    ],
    submit: t('Add column'),
    extra: formulaExtra(sheet),
    check: (v) => (v.expr.trim() ? formulaProblem(then, v.expr) && formulaProblem(sheet, v.expr) : t('A formula column needs a formula.')),
  })
  if (!got) return
  const id = `f-${Math.floor(Date.now() % 1e8).toString(36)}`
  // THE TYPE COMES FROM WHAT THE EXPRESSION RETURNS, not from a constant. This
  // line used to read `type: 'number'` — so a column of surnames arrived
  // badged NUMBER, right-aligned, filtered with numeric operators and totalling
  // to nothing. computedtype.ts runs the expression against this sheet and
  // judges the values; when they cannot be judged it says text, which is the
  // type that makes no claim.
  // …and a number computed from Money is Money, with its format and unit, so
  // `Value * 2` prints £8,600 beside £24,800 rather than 8600 beside 24,800.
  const inferred = inferComputedType(formulaProblem(then, got.expr) ? sheet : then, got.expr)
  store.commit({
    op: 'addColumn', sheet: sheet.id,
    column: {
      id, name: got.name.trim() || t('Computed'),
      type: inferred.type, ...inferred.carry, formula: got.expr,
    },
  })
}

/** Double-clicking a computed cell edits the expression that produced it. */
/** `typed` is what somebody has typed so far, the `=` included. */
/** Why this cannot be a column's formula. (a lone `=` is one that somebody has begun, and not "no formula") */
const columnProblem = (sheet: TableSheet, then: TableSheet, col: Column, text: string): string | null => {
  const expr = text.trim().replace(/^=\s*/, ''), words = columnWords(then.columns), own = then.columns.findIndex((c) => c.id === col.id)
  if (own >= 0 && dependencies(expr).some((d) => words.get(d.toLowerCase()) === own)) return t('“{col}” cannot be calculated from itself. Use another column.', { col: col.name })
  return text.trim() === '=' ? t('There’s a problem with this formula: it ends after “{near}”, where a value is missing.', { near: '=' }) : formulaProblem(then, expr) && formulaProblem(sheet, expr)
}

async function editFormula(store: Store, sheet: TableSheet, col: Column, typed?: string): Promise<void> {
  const bare = (x: string): string => x.trim().replace(/^=\s*/, ''), then = asNamed(sheet)
  const got = await askForm({
    title: t('Formula for “{col}”', { col: col.name }),
    fields: [{ key: 'expr', label: t('Formula'), value: typed ?? col.formula ?? '', typed: typed !== undefined, mono: true }],
    hint: t('Leave it empty to turn this back into an ordinary column.'),
    submit: t('Save formula'),
    extra: formulaExtra(sheet),
    check: (v) => columnProblem(sheet, then, col, v.expr),
  })
  if (got) setFormula(store, sheet, col, bare(got.expr))
}

/** ⇧F3: a function looked for by name, for the cell of a spreadsheet; for a calculated column, its formula. */
async function insertFunction(store: Store, grid: Grid): Promise<void> {
  if (store.readOnly) return
  if (!grid.canvas) { const c = grid.visibleColumns()[grid.sel.cursor.col]; if (c?.formula) void editFormula(store, grid.sheet, c); return }
  // (as from the bar: it goes to its cell wherever that is by then)
  const { row, col } = grid.sel.cursor, had = grid.cvSourceAt(row, col), write = grid.barWrites()
  const got = await askForm({
    title: t('Formula for “{col}”', { col: canvasKey(row, col) }),
    fields: [{ key: 'expr', label: t('Formula'), value: had.startsWith('=') ? had : '=', typed: true, mono: true }],
    submit: t('Save formula'),
    extra: (inputs, revalidate) => functionPicker(inputs.expr as HTMLInputElement, [], FUNCTIONS, revalidate),
    check: (v) => (v.expr.trim() === '=' || !v.expr.trim() ? t('Pick a function, or type a formula.') : v.expr.trim().startsWith('=') ? formulaRefusal(v.expr.trim()) : null),
  })
  const why = got && write(got.expr.trim())
  if (why) grid.onNotice?.([t('Not entered: {what}', { what: `“${got.expr}”. ${why}` })])
}

function setFormula(store: Store, sheet: TableSheet, col: Column, expr: string): void {
  const then = asNamed(sheet)
  if (!expr) {
    store.commit({ op: 'setColumn', sheet: sheet.id, col: col.id, patch: { formula: undefined } })
    return
  }
  // RE-INFER, BUT NEVER OVERRULE A PERSON. Changing `Value * Rate` to a text
  // split should re-type the column, or the badge goes on lying — but a type
  // somebody chose by hand in the panel is a decision, and silently undoing it
  // on the next formula edit is the worse of the two failures. So the type
  // moves only while it still matches what the OLD expression produced, which
  // is exactly the case "nobody has touched this".
  const before = inferComputedType(sheet, col.formula ?? '', col.id)
  const after = inferComputedType(formulaProblem(then, expr) ? sheet : then, expr, col.id)
  const say = (patch: Record<string, unknown>): void => store.commit({ op: 'setColumn', sheet: sheet.id, col: col.id, patch })
  // (words that the new type cannot hold: the formula goes in, and the type stays. The store refuses such a type with an error)
  try { say(retypePatch(col, before, after, expr)) } catch { say({ formula: expr }) }
}


// --- menus -------------------------------------------------------------------

/** A small popover, dismissed by the next click anywhere. */
/**
 * A small modal form — the replacement for `window.prompt`.
 *
 * WHY THIS EXISTS AT ALL. Four call sites used `window.prompt`, and one of them
 * was the Formula button, the app's headline feature. Native modals are not
 * available everywhere a self-contained HTML file is opened: embedded webviews
 * (Slack, Teams, an iOS mail preview), sandboxed iframes without `allow-modals`,
 * and any tab where the reader has ticked "prevent this page from creating
 * additional dialogs". In the return-null variant the button is simply dead; in
 * the throwing variant the click handler dies half-way through. Measured in this
 * project's own browser pane: clicking Formula did nothing at all — no dialog,
 * no column, no message, not even a console line. For a document whose entire
 * premise is that it opens anywhere, that is the wrong foundation.
 *
 * `prompt` also cannot do the things this form needs: two fields at once, a
 * list of the columns you may refer to, and an error that appears as you type
 * rather than after you commit. dash already made this argument once — see
 * `retype` above, "A POPOVER, not window.prompt" — and the topbar was simply
 * never converted.
 *
 * `check` runs on every keystroke: return a message to block submission and
 * show it, or null to allow. Resolves with the field values, or null if the
 * reader cancelled.
 */
interface AskField {
  key: string
  label: string
  value?: string
  /** `value` is what the person is in the middle of typing: the caret goes after it */
  typed?: boolean
  placeholder?: string
  /** formulas and ids are read character by character; prose is not */
  mono?: boolean
  /** a CHOICE rather than text: [value, label] pairs, drawn as a select */
  options?: Array<readonly [string, string]>
}

function askForm(opts: {
  title: string
  fields: AskField[]
  hint?: string
  submit?: string
  check?: (values: Record<string, string>) => string | null
  /** More of the form, below the hint — given the inputs and a way to re-run
   *  `check`; its `onKey` sees each key first and returns true to keep it. */
  extra?: (inputs: Record<string, HTMLInputElement | HTMLSelectElement>, revalidate: () => void) => {
    el: HTMLElement; onKey?: (e: KeyboardEvent) => boolean
  }
}): Promise<Record<string, string> | null> {
  return new Promise((resolve) => {
    document.querySelector('.dx-ask-back')?.remove()
    const back = document.createElement('div')
    back.className = 'dx-ask-back'
    const card = document.createElement('div')
    card.className = 'dx-ask'
    card.setAttribute('role', 'dialog')
    card.setAttribute('aria-modal', 'true')

    const h = document.createElement('h2')
    h.className = 'dx-ask-title'
    h.textContent = opts.title
    card.append(h)

    const inputs: Record<string, HTMLInputElement | HTMLSelectElement> = {}
    for (const f of opts.fields) {
      const row = document.createElement('label')
      row.className = 'dx-ask-row'
      const lab = document.createElement('span')
      lab.textContent = f.label
      let inp: HTMLInputElement | HTMLSelectElement
      if (f.options) {
        const sel = document.createElement('select')
        sel.className = 'dx-ask-in'
        for (const [v, l] of f.options) {
          const o = document.createElement('option')
          o.value = v
          o.textContent = l
          sel.append(o)
        }
        if (f.value !== undefined) sel.value = f.value
        inp = sel
      } else {
        const text = document.createElement('input')
        text.className = `dx-ask-in${f.mono ? ' dx-ask-mono' : ''}`
        text.value = f.value ?? ''
        if (f.placeholder) text.placeholder = f.placeholder
        text.spellcheck = false
        inp = text
      }
      row.append(lab, inp)
      card.append(row)
      inputs[f.key] = inp
    }

    if (opts.hint) {
      const hint = document.createElement('p')
      hint.className = 'dx-ask-hint'
      hint.textContent = opts.hint
      card.append(hint)
    }

    // The error sits UNDER THE FIELDS and above any reference list, so it is
    // next to what it is about while the reader types. Announced politely: a
    // screen reader hears "Something has to follow “+”" as it happens.
    const err = document.createElement('p')
    err.className = 'dx-ask-err'
    err.setAttribute('role', 'status')
    err.setAttribute('aria-live', 'polite')
    err.hidden = true
    card.append(err)

    const foot = document.createElement('div')
    foot.className = 'dx-ask-foot'
    const cancel = document.createElement('button')
    cancel.type = 'button'
    cancel.className = 'dx-btn'
    cancel.textContent = t('Cancel')
    const ok = document.createElement('button')
    ok.type = 'button'
    ok.className = 'dx-btn dx-ask-go'
    ok.textContent = opts.submit ?? t('OK')
    foot.append(cancel, ok)
    card.append(foot)

    let extraKey: ((e: KeyboardEvent) => boolean) | undefined
    if (opts.extra) {
      const x = opts.extra(inputs, () => { validate() })
      extraKey = x.onKey
      card.insertBefore(x.el, foot)
    }

    const values = (): Record<string, string> => {
      const out: Record<string, string> = {}
      for (const k of Object.keys(inputs)) out[k] = inputs[k].value
      return out
    }
    const validate = (): boolean => {
      const msg = opts.check ? opts.check(values()) : null
      err.hidden = !msg
      err.textContent = msg ?? ''
      ok.disabled = !!msg
      return !msg
    }

    const done = (v: Record<string, string> | null): void => {
      back.remove()
      document.removeEventListener('keydown', onKey, true)
      resolve(v)
    }
    // CAPTURE phase, and stopped here: the grid has a document-level key
    // handler that turns a printable character into a cell edit, so without
    // this, typing a formula also types it into the sheet behind the dialog.
    const onKey = (e: KeyboardEvent): void => {
      if (!back.contains(e.target as Node)) return
      e.stopPropagation()
      if (e.key === 'Escape') { e.preventDefault(); done(null); return }
      if (extraKey?.(e)) return
      // Enter SUBMITS from a field. On a focused button it is that button's own
      // click (Cancel, a function in the list) — it used to submit from there
      // too, so Enter on a focused Cancel added the column.
      const inField = Object.values(inputs).includes(e.target as HTMLInputElement)
      if (e.key === 'Enter' && inField && validate()) { e.preventDefault(); done(values()) }
    }
    document.addEventListener('keydown', onKey, true)

    for (const k of Object.keys(inputs)) inputs[k].addEventListener('input', validate)
    for (const k of Object.keys(inputs)) inputs[k].addEventListener('change', validate)
    cancel.addEventListener('click', () => done(null))
    ok.addEventListener('click', () => { if (validate()) done(values()) })
    // A click on the backdrop cancels; a click inside must not.
    back.addEventListener('mousedown', (e) => { if (e.target === back) done(null) })

    back.append(card)
    document.body.append(back)
    validate()
    const first = inputs[opts.fields[0].key]
    first?.focus()
    if (first instanceof HTMLInputElement) { if (opts.fields[0].typed) first.setSelectionRange(first.value.length, first.value.length); else first.select() }
  })
}


/** a file this large takes more than a moment to read */
const LONG_XLSX = 200_000

/** Open a .xlsx. Every worksheet arrives as its own dash sheet. */
async function pickXlsx(store: Store, host: HTMLElement, grid: Grid): Promise<void> {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  input.addEventListener('change', () => {
    const f = input.files?.[0]
    if (!f) return
    if (refuseWrite(host, store)) return
    void f.arrayBuffer().then((buf) => working(t('Reading {name}…', { name: f.name }), async () => {
      try {
        // See dropopen.ts for why `names` and `installNames` are one change:
        // the live-formula gate trusts that a name it was told about exists.
        const r = await importXlsx(new Uint8Array(buf), {
          source: f.name, at: new Date().toISOString(),
          idPrefix: `xl-${Math.floor(Date.now() % 1e8).toString(36)}`,
          names: true,
          layout: 'auto',   // the same door as a drop: see dropopen.ts
        })
        const who = importedAuthor(store.doc, r.author)
        if (r.sheets.length) store.commit([...importPatches(store.doc, r.sheets, r.names), ...who.patches])
        if (r.sheets.length) grid.setSheet(r.sheets[0].id)
        showFindings(host, importStrip(f.name, [...r.findings, ...who.findings], [...r.all, ...who.findings]))
      } catch (e) {
        // A refusal, not a crash: the file on disk is untouched.
        showFindings(host, [{ message: `${t('That .xlsx could not be opened.')} ${e instanceof Error ? e.message : String(e)}` }] as never)
      }
    }, buf.byteLength > LONG_XLSX))
  })
  input.click()
}

/**
 * Save as .xlsx. `grid.computed` carries the formula columns' VALUES, which are
 * never stored — without them a computed column exports empty, and the exporter
 * says so in its findings rather than shipping blanks quietly.
 */
async function saveXlsx(
  store: Store, host: HTMLElement,
  shown: { id: string; computed: Map<string, unknown[]> } | null,
): Promise<void> {
  // WHAT IS NOT IN THE FILE HAS TO BE SAID. `exportXlsx` writes datasets and
  // spreadsheets, and the values of pivots, and skips every other kind in silence,
  // so a workbook with one downloads as a plausible-looking .xlsx that is
  // quietly missing part of the work. It reports the no-datasets case itself; the dropped ones
  // it does not, and a colleague opening the file has no way to know.
  const dropped = store.doc.sheets.filter((s) => s.kind !== 'table' && s.kind !== 'canvas' && s.kind !== 'pivot')
  if (dropped.length === store.doc.sheets.length) {
    showFindings(host, [{
      message: t('This workbook has no dataset sheet, and .xlsx export writes datasets. Nothing was downloaded.'),
    }])
    return
  }
  const r = await working(t('Writing the Excel file…'), () => exportXlsx(liveDoc(store.doc, store.revision), {
    at: new Date(),
    computed: Object.fromEntries(store.doc.sheets.filter((s): s is TableSheet => s.kind === 'table')
      .map((s) => [s.id, shown?.id === s.id ? shown.computed : columnsSeen(store.doc, s)])),
  }), store.doc.sheets.reduce((n, s) => n + (s.kind === 'canvas' ? Object.keys(s.cells).length : s.kind === 'table' ? s.columns.length * s.rids.reduce((k, [, c]) => k + c, 0) : 0), 0) > 20_000)
  const more: Listed[] = [...r.findings, ...(dropped.length ? [{
    code: 'part-dropped', message: t('{n} sheet(s) are not datasets and are not in the .xlsx: {names}.', { n: String(dropped.length), names: dropped.map((s) => (s as { name: string }).name).join(', ') }),
  }] : [])]
  if (!await askExport(store.doc.docId, more)) return
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([r.bytes as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }))
  a.download = xlsxFileName(store.doc.title)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  showFindings(host, more)
}

