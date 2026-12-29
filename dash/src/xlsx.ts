// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// .xlsx — SpreadsheetML in, SpreadsheetML out.
//
// THE REASON THIS EXISTS. Nobody adopts a spreadsheet they cannot get their
// existing files into, or get their work out of. CSV is the interchange format
// people already have and import.ts handles it; .xlsx is the format their work
// is actually IN, and a tool that can only read a flattened, untyped, formula-
// less copy of it is a tool people try once. This module is the other half of
// the door, and the export half matters more than it looks: an importer with no
// exporter is a roach motel, and people can tell.
//
// NO DEPENDENCY, ON PURPOSE. SheetJS is larger than this entire product and
// JSZip roughly doubles it, so either one is paid for by every user who opens
// any workbook, forever, to serve a format many of them never touch. What .xlsx
// needs is a ZIP (zip.ts) and the fraction of SpreadsheetML that carries values,
// types, number formats and formulas. That fraction is this file.
//
// THE THREE SILENT DISASTERS, in the order they cost, because every one of them
// produces a file that OPENS, fills the grid, computes its totals, and is wrong:
//
//   1. THE DATE EPOCH. A workbook is on the 1900 serial system or the 1904 one,
//      and the difference is 1,462 days — four years and a day. Nothing on
//      screen says which; it is one attribute in workbook.xml, and a reader
//      that assumes 1900 shifts every date in every Mac-authored file by four
//      years without a word. Worse, the 1900 system has a deliberate BUG: it
//      believes 1900 was a leap year (Lotus did, and compatibility outlived the
//      reason), so serials 1–59 and 61+ need different epochs and serial 60 is
//      a day that never existed. All three cases are handled below and all
//      three are in the rig.
//   2. PERCENT IS ALREADY A FRACTION. Excel stores 15% as 0.15 and dash stores
//      percent as a fraction too, so the value passes through UNCHANGED. The
//      instinct to multiply by 100 on the way in — because the cell *said* 15 —
//      is how a margin column becomes 1500%.
//   3. THE CACHED VALUE IS THE TRUTH, THE FORMULA IS THE PROVENANCE. A formula
//      cell carries both. Importing only the formula means every cell dash
//      cannot evaluate reads `#NAME?` where a number used to be; importing only
//      the value throws away what the workbook was FOR. So both are taken, and
//      the formula is only made LIVE when dash can actually evaluate it — see
//      `liveFormula` for the three ways that can fail, one of which (a
//      cross-sheet reference) would otherwise resolve silently against the
//      wrong sheet.
//
// AND THE import.ts PRINCIPLE, which is the house style: where the file is
// genuinely AMBIGUOUS, refuse and report rather than pick. `XlsxFinding` is
// deliberately the same shape as `ImportFinding` so one banner renders both.
//
// WHAT IS CARRIED BESIDES VALUES, because a file that says something dash can
// hold and is not asked is a loss dash chose: data validation (`DataRule`),
// defined names (`doc.names`), frozen panes (`sheet.frozen`), per-cell bold,
// colour, background and borders (`APPEARANCE_FIELDS`), and an Excel table's
// TOTALS ROW as the column property it already is in Microsoft's schema.
//
// WHAT IS DELIBERATELY NOT HERE, and why, so nobody thinks it was forgotten:
// charts, images, pivot tables, comments, VBA. All of them survive as unread
// parts on import (we drop them) and are not written on export. dash's own
// chart tiles are derived from columns and would have to be REBUILT as
// DrawingML, which is a larger module than this one for a feature whose data
// is exported anyway. Conditional formatting IS carried, both ways, by
// condfmtxlsx.ts — what it cannot carry it counts in a finding.

import { columnId } from './sync/safekey.ts'
import {
  readZip, writeZip, ZipError, ZipLimitError, type ZipEntry,
} from './zip.ts'
import {
  colToLetters, formatRef, formatSpan, lettersToCol, mapNames, mapRefs, mapStructured, parseRange, parseRef, moveSpan, qualify,
  renameSheetRefs, REF_ERR, shiftRefsForInsert,
} from './a1.ts'
import {
  cellKey, documentNames, expandNames, nameText, recalcWorkbook, translateCellFormula, validateDefinedName, workbookSources, type CellRecalc, type NameProblem,
} from './cellformula.ts'
import { calculateAll } from './calc.ts'
import { readPivotSpec } from './pivot.ts'
import { pivotCells } from './pivotcells.ts'
import { pivotsAsSheets } from './pivotgrid.ts'
import { placedList } from './placedgrid.ts'
import { emptyArgumentTo, FormulaError, FUNCTIONS, hasOwnFormulas, isErr } from './formula.ts'
import { numberIn } from './xlrules.ts'
import { COUNTS_PLACES, needsArray, readsOf, respell, settle, tableCells, unreachable, withoutTables, type LiveCell, type TableAt, type Reads, type Spelling, type Stored } from './xlsxlive.ts'
import { ownColumns } from './colnames.ts'
import { boundNames, fromXlsxFormula, toXlsxFormula, XLFN_LIVE } from './xlfn.ts'
import { seenColumns } from './seencolumns.ts'
import { flattenPlaced } from './tableize.ts'
import { filteredOut } from './sheetfilter.ts'
import type { Judged, Rect } from './placement.ts'
import { comesTo, holdingOf, LONGEST_FORMULA, type Holding } from './excelsafe.ts'
import { resolveStructured, tableIndex } from './structured.ts'
import { filterFromXlsx, filterToXlsx, general, type SeenCell, type Xml } from './xlsxfilter.ts'
import { formatCode, isNumberCode } from './numfmt.ts'
import { canvasShown } from './canvascell.ts'
import { outlineAttrs, outlineFromXlsx, outlineOf, outlineToXlsx, runAt, sheetFormatPrOutline, type Outline, type XlsxOutlineEntry } from './outline.ts'
import { hasProtection, mayFilter, protectedRanges, sheetProtection } from './protect.ts'
import { t } from './i18n.ts'
import { chartParts, placeCharts, readCharts, type ChartParts, type FoundChart, type HiddenCells } from './xlsxchart.ts'
import { ROW_PX, USUAL, fitted, fontName, fontSize } from './fonts.ts'
import { failedIn, keptAsText } from './import.ts'
import { asWritten } from './sync/value.ts'
import { SYSTEM_DATE, SYSTEM_DATE_TIME, formatValue, readPattern, shownCode } from './format.ts'
import { readCell, type Patch } from './store.ts'
import type {
  CanvasCell, CanvasSheet, CellOverride, Column, ColumnData, ColumnType, DashDoc,
  DataRule, DefinedName, TableSheet,
} from './model.ts'
import { boxRef, canvasRules, columnRule, describeRule, refBox } from './datavalid.ts'
import { mergeRef, mergesOf, parseMergeRef, type Merge } from './merge.ts'
import { dxfXml, readCondFmt, dxfsLost, readDxfs, writeCondFmt } from './condfmtxlsx.ts'
import { readCellRules, writeCellRules } from './cellrulesxlsx.ts'
import { rulesOf } from './cellrules.ts'
import type { CellStyle } from './condfmt.ts'
import { safeLink } from './hyperlink.ts'
import { safeHref } from './kinds.ts'
import { pageSetupFromXl, pageSetupToXl, printNamesXml, printNameToField, type PageSetup } from './pagesetup.ts'
import { isTemporalPattern, isTimeOnlyPattern } from './datetime.ts'

/**
 * Excel's sheet bounds — XFD1048576. The same numbers as grid.ts's
 * `CANVAS_MAX_ROWS` / `CANVAS_MAX_COLS` (spelled again because grid.ts is DOM
 * code and this module runs in node; scripts/test-dash-xlsx-grid.ts holds the
 * two pairs equal). a1.ts can SPELL `ZZZ9999999`, so a cell reference in a file
 * is not proof it is inside the sheet: everything past these is refused.
 */
const SHEET_MAX_ROWS = 1_048_576
const SHEET_MAX_COLS = 16_384

// --- findings ---------------------------------------------------------------

/**
 * One thing the import or export decided on your behalf, in the same shape as
 * `import.ts`'s `ImportFinding` — deliberately, so `showFindings` renders both
 * without knowing which produced it. The `code` is for tests and future UI; the
 * `message` is what a person reads.
 */
export interface XlsxFinding {
  code:
    | 'date-system' | 'date-1900-bug' | 'merged-cells' | 'mixed-types'
    | 'coerce-failed' | 'no-header' | 'duplicate-header' | 'empty-header'
    | 'pivot-values' | 'formula-not-live' | 'formula-differs' | 'as-seconds' | 'hidden-sheet' | 'sheet-skipped' | 'table-flattened' | 'groups-dropped' | 'rows-shown' | 'hidden-column' | 'protection-dropped' | 'protection-kept' | 'part-dropped' | 'filter' | 'link-dropped' | 'print-setup' | 'time-of-day'
    | 'leading-blanks' | 'formula-column' | 'chart-dropped' | 'chart-changed' | 'renamed-sheet'
    | 'data-validation' | 'defined-name' | 'header-row' | 'totals-row'
    | 'author' | 'notes' | 'cell-format' | 'look-dropped' | 'as-spreadsheet' | 'sheet-too-large' | 'conditional-format'
  sheet?: string
  column?: string
  message: string
}

export interface XlsxImportResult {
  /** `TableSheet`s (datasets) — and, with `layout` other than `'dataset'`,
   *  `CanvasSheet`s (spreadsheets) where a worksheet is not one clean table. */
  sheets: Array<TableSheet | CanvasSheet>
  findings: XlsxFinding[]
  /** every finding, where `findings` has the first of a kind and how many more: for the list, which folds them itself */
  all: XlsxFinding[]
  /** The workbook's own title, if `docProps/core.xml` carried one. */
  title?: string
  /** …and who made it, if that is somebody and not a program */
  author?: string
  /**
   * The workbook's `<definedNames>`, as `doc.names`. Present only when the
   * caller asked for them (`XlsxImportOpts.names`) — see the DEFINED NAMES
   * section below for why the default is to leave them out rather than to
   * return a table nobody installs.
   */
  names?: Record<string, DefinedName>
}

// --- a very small XML reader --------------------------------------------------
//
// DOMParser would be free in the browser and is the obvious choice — and it is
// the wrong one twice over. It does not exist in node, so the rig could not
// test a single line of the import path, which for a format this full of silent
// failures is not a trade worth making; and it builds a full DOM for a
// worksheet that can be a hundred megabytes of XML, when all we do is stream
// through it once.
//
// SCANNING WITH REGEX IS SAFE HERE, and only here, for a reason worth writing
// down: XML forbids a raw `<` in element content and in attribute values, so
// `</c>` cannot appear inside a `<c>` element — a non-greedy match to the next
// close tag cannot overshoot. That guarantee does NOT hold for HTML, and it
// stops holding the moment an element can nest inside itself. None of the
// elements read here can (`row` never contains `row`, `c` never contains `c`).

type Attrs = Map<string, string>

const ATTR_RE = /([\w:.-]+)\s*=\s*"([^"]*)"/g

/** Attributes of one start tag. A Map, not an object: attribute names come out
 *  of the file, and `__proto__="…"` is legal XML. */
function attrs(s: string): Attrs {
  const out: Attrs = new Map()
  ATTR_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = ATTR_RE.exec(s))) out.set(m[1], unescapeXml(m[2]))
  return out
}

/** `r:id`, `id`, `x:id` — producers differ on prefixes and we do not care. */
export function attr(a: Attrs, name: string): string | undefined {
  const v = a.get(name)
  if (v !== undefined) return v
  for (const [k, val] of a) if (k === name || k.endsWith(`:${name}`)) return val
  return undefined
}

const NS = '(?:[A-Za-z0-9_.-]+:)?'

/** Every `<name …>…</name>` (and `<name …/>`) at any depth, in document order. */
export function* elements(xml: string, name: string): Generator<{ a: Attrs; body: string }> {
  // Start tag and end tag by a pattern each: one pattern for both read the rest of the
  // file again for every start tag that has no end.
  // (`<` cannot be inside a tag: without that, a tag with no end was read to the end
  // of the file, for each of them.)
  const open = new RegExp(`<${NS}${name}(\\s[^<>]*|/)?>`, 'g'), shut = new RegExp(`</${NS}${name}\\s*>`, 'g')
  let m: RegExpExecArray | null, more = true
  while ((m = open.exec(xml))) {
    if (m[1]?.endsWith('/')) { yield { a: attrs(m[1].slice(0, -1)), body: '' }; continue }
    if (!more) continue
    shut.lastIndex = open.lastIndex
    const e = shut.exec(xml)
    if (!e) { more = false; continue }
    const body = xml.slice(open.lastIndex, e.index)
    open.lastIndex = shut.lastIndex
    yield { a: attrs(m[1] ?? ''), body }
  }
}

/** The first such element, or undefined. */
export function element(xml: string, name: string): { a: Attrs; body: string } | undefined {
  for (const e of elements(xml, name)) return e
  return undefined
}

const NUM_ENT = /&#(x?)([0-9A-Fa-f]+);/g
const NAMED_ENT: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
}

/**
 * XML text back to a string.
 *
 * `_xHHHH_` is Excel's own escape for characters XML cannot carry, and it is
 * decoded ONLY for control characters (< 0x20). The escape is ambiguous with
 * ordinary text — a product code literally called `_x0041_` exists — and Excel
 * resolves that by escaping the underscore too (`_x005F_x0041_`), which we
 * would have to unwind in the right order to get right. Limiting the decode to
 * control characters keeps the case that actually occurs (`_x000D_`, a carriage
 * return inside a shared string) and cannot corrupt a product code.
 */
export function unescapeXml(s: string): string {
  if (!s) return s
  let out = s
  if (out.includes('&')) {
    out = out.replace(NUM_ENT, (_, hex, digits) =>
      String.fromCodePoint(parseInt(digits, hex ? 16 : 10)))
      .replace(/&(amp|lt|gt|quot|apos);/g, (_, n: string) => NAMED_ENT[n])
  }
  if (out.includes('_x00')) {
    out = out.replace(/_x00([01][0-9A-Fa-f])_/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
  }
  return out
}

/**
 * A string into XML text.
 *
 * Control characters are STRIPPED rather than escaped. XML 1.0 simply cannot
 * carry most of them at any encoding, and Excel treats a file containing one as
 * corrupt — the "we found a problem with some content" dialog, which is the
 * exact outcome this whole exporter is judged on. Tab, newline and carriage
 * return are legal and stay.
 */
export function escapeXml(s: string): string {
  let out = ''
  for (const ch of s) {
    const c = ch.codePointAt(0)!
    if (c < 0x20 && c !== 9 && c !== 10 && c !== 13) continue
    if (c === 0xfffe || c === 0xffff) continue
    out += ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;'
      : ch === '"' ? '&quot;' : ch
  }
  return out
}

// --- dates --------------------------------------------------------------------

/** ms per day, spelled out because a bare 86400000 in date maths is unreadable. */
const DAY = 86_400_000

/**
 * A serial number to an ISO date (or date-time).
 *
 * THE 1900 LEAP BUG, in full, because getting it approximately right is worse
 * than getting it wrong loudly. Excel's 1900 system believes 1900 was a leap
 * year, so its day numbering runs:
 *
 *     1  → 1900-01-01        (epoch 1899-12-31)
 *     59 → 1900-02-28
 *     60 → "1900-02-29"      a day that does not exist
 *     61 → 1900-03-01        (epoch 1899-12-30, and from here on)
 *
 * A single epoch therefore cannot be right for the whole range. Almost every
 * implementation uses 1899-12-30 throughout, which is correct for every date
 * after February 1900 and off by one for every date before it — invisible,
 * unless your data is a century old, in which case it is invisible AND wrong.
 *
 * The 1904 system (Mac Excel's default until 2011, and still what a converted
 * file carries) has no such bug: serial 0 is 1904-01-01.
 */
export function serialToIso(serial: number, epoch1904: boolean, wantTime = false): string | null {
  if (!Number.isFinite(serial)) return null
  const whole = Math.floor(serial)
  const frac = serial - whole
  let ms: number
  if (epoch1904) {
    ms = Date.UTC(1904, 0, 1) + whole * DAY
  } else {
    if (whole === 60) {
      // The impossible day. Reported as a finding by the caller; rendered as
      // Excel renders it, because pretending it is 1900-02-28 or 1900-03-01
      // silently moves someone's data by a day.
      return wantTime ? `1900-02-29T${clock(frac)}` : '1900-02-29'
    }
    ms = (whole < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30)) + whole * DAY
  }
  const d = new Date(ms)
  if (!Number.isFinite(d.getTime())) return null
  const iso = `${String(d.getUTCFullYear()).padStart(4, '0')}-${
    String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
  return wantTime ? `${iso}T${clock(frac)}` : iso
}

/** The fraction of a day as `HH:MM:SS`. */
function clock(frac: number): string {
  // Round to the nearest second FIRST: 0.5 of a day held as a float is
  // 11:59:59.999… often enough to matter, and truncating gives 11:59:59.
  let secs = Math.round(frac * 86400)
  if (secs >= 86400) secs = 86399
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`
}

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/

/**
 * An ISO date string to a 1900-system serial — the inverse of the above, and it
 * has to carry the same leap bug or a round trip moves early-1900 dates by a
 * day. Exports always use the 1900 system, so there is no epoch to choose.
 */
export function isoToSerial(iso: string, limit = false): number | null {
  const m = ISO_RE.exec(iso.trim())
  if (!m) return null
  const at = new Date(Date.UTC(2000, +m[2] - 1, +m[3]))
  at.setUTCFullYear(+m[1], +m[2] - 1, +m[3])
  const phantom = m[1] === '1900' && m[2] === '02' && m[3] === '29', days = phantom ? 61 : (at.getTime() - Date.UTC(1899, 11, 30)) / DAY
  // One that is in no calendar (30 February), or from before Excel's first (its 0 is read as 1899-12-31): it has no number there and stays
  // the text that it is. As the `limit` of a rule or a filter it has one, which every day in Excel is after.
  if (!phantom && (!Number.isFinite(days) || at.getUTCMonth() !== +m[2] - 1 || (days < 1 && !limit))) return null
  const time = (Number(m[4] ?? 0) * 3600 + Number(m[5] ?? 0) * 60 + Number(m[6] ?? 0)) / 86400
  // Below serial 61 Excel's numbering is one AHEAD of a sane epoch, because of
  // the phantom 29 February.
  return (phantom ? 60 : days < 61 ? days - 1 : days) + time
}

// --- number formats ------------------------------------------------------------

/**
 * THE BUILT-IN FORMATS. Excel writes them by number alone, without their code, so these are the most frequent ones in real files. Each has
 * the code that Microsoft documents for it and goes the way of every other code. (They stood here as classes of format, and 12,000
 * under `#,##0_);(#,##0)` came in as $12,000.00.) 14 and 22 are the system's own short date: whoever looks sees their own order
 * (format.ts `SYSTEM_DATE`), and they go back by number.
 *
 * Not here: 27 to 36 and 50 to 58, dates of the Japanese, Chinese and Korean Excel, which say something else in each.
 */
const BUILTIN: Readonly<Record<number, string>> = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00',
  5: '$#,##0_);($#,##0)', 6: '$#,##0_);[Red]($#,##0)', 7: '$#,##0.00_);($#,##0.00)', 8: '$#,##0.00_);[Red]($#,##0.00)',
  9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??',
  14: SYSTEM_DATE, 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: SYSTEM_DATE_TIME,
  37: '#,##0_);(#,##0)', 38: '#,##0_);[Red](#,##0)', 39: '#,##0.00_);(#,##0.00)', 40: '#,##0.00_);[Red](#,##0.00)',
  41: '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)', 42: '_($* #,##0_);_($* (#,##0);_($* "-"_);_(@_)',
  43: '_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)', 44: '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '##0.0E+0', 49: '@',
}

const CURRENCY = /[$£€¥₹₩]|\[\$|"[A-Z]{3}"/

/**
 * What a custom format code MEANS, for the purpose of choosing a column type.
 *
 * The parsing that matters is what to IGNORE. A format code is full of
 * characters that look like date tokens and are not:
 *
 *   "GBP"     a quoted literal — `m` inside "Amount" is not a month
 *   \-  \(    an escaped character — the `\d` in `#,##0\d` is a literal d
 *   _0        a width-skip whose argument is the NEXT character
 *   [Red]     a colour or a condition — but `[h]` is elapsed hours, a TIME
 *   ;         section separator (positive;negative;zero;text)
 *
 * Stripping those first is the whole job; what remains can be tested for date
 * letters. Not stripping them was the first implementation, and `#,##0;\(#,##0\)`
 * — an ordinary accounting number — came out as a DATE, because of the `\(`.
 */
export function classifyFormat(code: string): 'date' | 'time' | 'percent' | 'money' | 'text' | 'number' {
  code = (code ?? '').replace(/General/gi, '')
  if (!code) return 'number'
  const money = CURRENCY.test(code)
  let s = ''
  let elapsed = false
  for (let i = 0; i < code.length; i++) {
    const c = code[i]
    // THE FIRST SECTION DECIDES. A code is `positive;negative;zero;text`, and
    // the `@` in Excel's own accounting format (`…;_(@_)`) only says how a
    // TEXT value would be drawn — reading it as "this column is text" turned
    // every accounting-formatted number into a string.
    if (c === ';') break
    if (c === '"') { const j = code.indexOf('"', i + 1); i = j < 0 ? code.length : j; continue }
    if (c === '\\' || c === '_' || c === '*') { i++; continue }
    if (c === '[') {
      const j = code.indexOf(']', i)
      const inner = code.slice(i + 1, j < 0 ? code.length : j)
      // [h] [hh] [m] [mm] [s] are ELAPSED time, not a colour or a condition.
      if (/^\[?[hms]+\]?$/i.test(inner)) elapsed = true
      i = j < 0 ? code.length : j
      continue
    }
    s += c
  }
  // `@` is the text placeholder, and it beats everything: a column formatted
  // `@` holds text even when every value in it looks like a number, which is
  // exactly what a column of ZIP codes or part numbers with leading zeros is.
  if (s.includes('@')) return 'text'
  if (s.includes('%')) return 'percent'
  const hasDate = /[yd]/i.test(s) || /\bmmm/i.test(s)
  const hasClock = elapsed || /h/i.test(s) || /s/i.test(s)
  // `m` alone is genuinely ambiguous — month or minute — and is resolved by
  // what it sits next to, exactly as Excel resolves it: after `h` or before
  // `s` it is minutes, otherwise it is a month.
  const bareM = /m/i.test(s) && !hasDate && !hasClock
  if (hasDate || bareM) return hasClock ? 'date' : 'date'
  if (hasClock) return 'time'
  if (money) return 'money'
  return 'number'
}

/** Does a date format also carry a time? Used to decide whether to keep one. */
const formatHasTime = (code: string): boolean => /h|\[h\]/i.test(code.replace(/"[^"]*"/g, ''))

// --- reading a workbook --------------------------------------------------------

interface Styles {
  /** cellXfs index → format code ('' = General). */
  xf: string[]
  /** cellXfs index → how the cell is DRAWN, or undefined for plain. */
  look: Array<CellLook | undefined>
  /**
   * cellXfs index → horizontal alignment and wrap, or undefined. Kept apart
   * from `look` on purpose: `look` is what the DATASET import has always
   * written onto overrides, and only the spreadsheet import (`readGridSheet`)
   * reads this one, so a dataset import is byte-for-byte what it was.
   */
  layout?: Array<{ align?: 'left' | 'center' | 'right'; valign?: string; wrap?: true } | undefined>
  /** cellXfs index → what of its look dash does not have (`lookLost`) */
  lost?: Array<{ turned: boolean; themed: boolean; heavy: boolean }>
  /** cellXfs index → may it be changed on a protected sheet (Excel's Locked taken off) */
  open?: boolean[]
  /** `<dxfs>` index → the style a conditional format's match wears */
  dxfs?: CellStyle[]
  dxfLost?: string[][]
}

/**
 * The appearance half of a style, in dash's own vocabulary
 * (`APPEARANCE_FIELDS`, model.ts) rather than Excel's.
 *
 * Finding 7 of the bounce test: every fixture bolded its header and its totals
 * row and not one imported cell carried `bold`, even though dash has had
 * per-cell bold, colour, background and borders since cellfmt.ts landed. The
 * file said so and dash threw it away without a word, then made the person do
 * it again by hand.
 *
 * WHAT IS NOT CARRIED, and why each is a drop rather than an approximation:
 *
 *   THEME AND INDEXED COLOURS. `<color theme="4" tint="0.4"/>` means "the
 *   fourth colour of whatever theme this workbook is wearing, lightened" —
 *   resolving it needs theme1.xml, the tint algebra, and the indexed palette,
 *   and getting it approximately right paints someone's brand colour a
 *   slightly different colour with no way to notice. Only an explicit
 *   `rgb="FFRRGGBB"` is read.
 *   PATTERN FILLS. dash's `bg` is one colour; a gray125 crosshatch is not one.
 *   ROTATED TEXT, INDENTS, and a part of a text with a look of its own. Named
 *   on import (`lookLost`).
 *   PER-EDGE border colours and weights. dash carries which edges, one colour
 *   and one style for the box, so a cell with a thick red top and a thin grey
 *   bottom keeps its edges and loses the difference between them.
 */
interface CellLook {
  strike?: true
  font?: string
  size?: number
  bold?: true
  italic?: true
  underline?: true
  color?: string
  bg?: string
  border?: string
  borderColor?: string
  borderStyle?: 'dashed' | 'dotted'
}

/** `FFCC0000` → `#cc0000`. ARGB, and the alpha is dropped: dash's colours are
 *  `#rrggbb` and every Excel cell colour anybody writes is opaque. A theme or
 *  indexed colour returns undefined — see the block above. */
function rgbOf(el: { a: Attrs } | undefined): string | undefined {
  if (!el) return undefined
  const raw = attr(el.a, 'rgb')
  if (!raw) return undefined
  const hex = raw.length === 8 ? raw.slice(2) : raw.length === 6 ? raw : ''
  return /^[0-9A-Fa-f]{6}$/.test(hex) ? `#${hex.toLowerCase()}` : undefined
}

/** `<b/>` is on, `<b val="0"/>` is off. The second spelling is what a style
 *  that TURNS OFF an inherited bold looks like, and reading it as on is how a
 *  whole sheet arrives bold. */
const flagOn = (body: string, name: string): boolean => {
  const el = element(body, name)
  if (!el) return false
  const v = attr(el.a, 'val')
  return v !== '0' && v !== 'false' && v !== 'none'
}

const EDGES: Array<[string, 'top' | 'right' | 'bottom' | 'left']> = [
  ['t', 'top'], ['r', 'right'], ['b', 'bottom'], ['l', 'left'],
]

function readStyles(xml: string): Styles {
  const codes = new Map<number, string>()
  for (const nf of elements(xml, 'numFmt')) {
    const id = Number(attr(nf.a, 'numFmtId'))
    const code = attr(nf.a, 'formatCode') ?? ''
    if (Number.isFinite(id)) codes.set(id, code)
  }

  // The three appearance tables, each indexed by the id an `<xf>` carries.
  // Scoped to their own block for the same reason cellXfs is below: `<font>`
  // also appears inside `<dxfs>` (conditional formats), and mixing the two
  // shifts every font id in the workbook.
  /** fonts and fills in a colour of the workbook's theme (its usual ink aside), and borders that are thick or double */
  const themed = new Set<string>(), heavy = new Set<number>()
  const inTheme = (el: { a: Attrs } | undefined): boolean => { const n = el ? attr(el.a, 'theme') : undefined; return n !== undefined && (Number(n) > 1 || Number(attr(el!.a, 'tint') ?? 0) !== 0) }
  const fonts: CellLook[] = []
  let usual: { name: string | null; size: number | null } | undefined
  const fontBlock = element(xml, 'fonts')
  for (const f of elements(fontBlock ? fontBlock.body : '', 'font')) {
    const look: CellLook = {}
    if (flagOn(f.body, 'b')) look.bold = true
    if (flagOn(f.body, 'i')) look.italic = true
    if (flagOn(f.body, 'u')) look.underline = true
    if (flagOn(f.body, 'strike')) look.strike = true
    // (the workbook's usual font and size are this grid's usual ones: only what differs is said of a cell)
    const face = element(f.body, 'name'), name = fontName(face && unescapeXml(attr(face.a, 'val') ?? '')), sz = element(f.body, 'sz'), size = fontSize(Number(sz ? attr(sz.a, 'val') : NaN))
    usual ??= { name, size }
    if (name && name !== usual.name) look.font = name
    if (size !== null && size !== usual.size) look.size = size
    const ink = element(f.body, 'color'), color = rgbOf(ink)
    if (color) look.color = color
    else if (ink && (inTheme(ink) || attr(ink.a, 'theme') === '0')) themed.add(`f${fonts.length}`)
    fonts.push(look)
  }

  const fills: Array<string | undefined> = []
  const fillBlock = element(xml, 'fills')
  for (const f of elements(fillBlock ? fillBlock.body : '', 'fill')) {
    const pf = element(f.body, 'patternFill')
    if (pf && attr(pf.a, 'patternType') === 'solid' && inTheme(element(pf.body, 'fgColor'))) themed.add(`b${fills.length}`)
    // Only a SOLID fill is a background dash can hold; a pattern is a texture.
    fills.push(pf && attr(pf.a, 'patternType') === 'solid'
      ? rgbOf(element(pf.body, 'fgColor')) : undefined)
  }

  const borders: CellLook[] = []
  const borderBlock = element(xml, 'borders')
  for (const b of elements(borderBlock ? borderBlock.body : '', 'border')) {
    let edges = ''
    let color: string | undefined
    let style: 'dashed' | 'dotted' | undefined
    for (const [letter, tag] of EDGES) {
      const e = element(b.body, tag)
      const st = e ? attr(e.a, 'style') ?? '' : ''
      if (!e || !st || st === 'none') continue
      if (/thick|medium|double/i.test(st)) heavy.add(borders.length)
      edges += letter
      color = color ?? rgbOf(element(e.body, 'color'))
      if (!style && /dash/i.test(st)) style = 'dashed'
      if (!style && /dot|hair/i.test(st)) style = 'dotted'
    }
    const look: CellLook = {}
    if (edges) look.border = edges
    if (edges && color) look.borderColor = color
    if (edges && style) look.borderStyle = style
    borders.push(look)
  }

  // ONLY the cellXfs block. `cellStyleXfs` has an identical `<xf>` shape and
  // comes FIRST in the file, so a scan for every `<xf>` in the document indexes
  // a cell's `s="12"` into the wrong table — the bug produces plausible formats
  // for the first few columns and nonsense after, which reads as random.
  const block = element(xml, 'cellXfs')
  const xf: string[] = []
  const look: Array<CellLook | undefined> = []
  const layout: NonNullable<Styles['layout']> = [], open: boolean[] = [], lost: NonNullable<Styles['lost']> = []
  if (block) {
    for (const e of elements(block.body, 'xf')) {
      const id = Number(attr(e.a, 'numFmtId') ?? 0)
      xf.push(codes.get(id) ?? BUILTIN[id] ?? '')
      const merged: CellLook = {
        ...(fonts[Number(attr(e.a, 'fontId') ?? 0)] ?? {}),
        ...(borders[Number(attr(e.a, 'borderId') ?? 0)] ?? {}),
      }
      const bg = fills[Number(attr(e.a, 'fillId') ?? 0)]
      if (bg) merged.bg = bg
      look.push(Object.keys(merged).length ? merged : undefined)
      // `<alignment horizontal="center" wrapText="1"/>`. Only the three
      // alignments dash draws are read; `general` is the type's own default
      // (dash's absent field), and fill/justify/distributed have no dash
      // spelling, so they stay absent rather than become a wrong one.
      const lock = element(e.body, 'protection')
      open.push(!!lock && /^(0|false)$/.test(attr(lock.a, 'locked') ?? ''))
      const al = element(e.body, 'alignment')
      const h = al ? attr(al.a, 'horizontal') ?? '' : ''
      const align = h === 'left' || h === 'right' || h === 'center' ? h
        : h === 'centerContinuous' ? 'center' : undefined
      const wt = al ? attr(al.a, 'wrapText') : undefined
      const wrap = wt === '1' || wt === 'true'
      const up = al ? attr(al.a, 'vertical') ?? '' : '', valign = up === 'top' ? up : up === 'center' || up === 'distributed' || up === 'justify' ? 'middle' : undefined
      lost.push({ turned: !!al && (Number(attr(al.a, 'textRotation') ?? 0) !== 0 || Number(attr(al.a, 'indent') ?? 0) > 0), themed: themed.has(`f${Number(attr(e.a, 'fontId') ?? 0)}`) || themed.has(`b${Number(attr(e.a, 'fillId') ?? 0)}`), heavy: heavy.has(Number(attr(e.a, 'borderId') ?? 0)) })
      layout.push(align || wrap || valign
        ? { ...(align ? { align } : {}), ...(valign ? { valign } : {}), ...(wrap ? { wrap: true as const } : {}) }
        : undefined)
    }
  }
  return { xf, look, layout, open, lost, dxfs: readDxfs(xml), dxfLost: dxfsLost(xml) }
}

/** a text of several parts, each with a look of its own */
const inParts = (body: string): boolean => [...elements(body, 'r')].length > 1 && /<(?:\w+:)?rPr\b/.test(body)

function readSharedStrings(xml: string): string[] & { parts?: Set<number> } {
  const out: string[] & { parts?: Set<number> } = []
  for (const si of elements(xml, 'si')) {
    // A rich-text string is a run of `<r><t>…</t></r>`; a plain one is a single
    // `<t>`. Concatenating every `<t>` handles both, and drops the formatting,
    // which dash has nowhere to put.
    let s = ''
    for (const t of elements(si.body, 't')) s += unescapeXml(t.body)
    if (inParts(si.body)) (out.parts ??= new Set()).add(out.length)
    out.push(s)
  }
  return out
}

/** What of the look of a sheet dash leaves out, said once for all of it. */
function lookLost(p: ReturnType<typeof readSheetCells>, sheet: string, styles: Styles, findings: XlsxFinding[]): void {
  const n = { turned: 0, themed: 0, heavy: 0 }
  for (const c of [...p.cells, ...p.styled]) { const x = styles.lost?.[c.s]; if (x) for (const k of ['turned', 'themed', 'heavy'] as const) if (x[k]) n[k]++ }
  const list = [n.themed ? t('colours of the workbook’s theme ({n})', { n: n.themed }) : '', p.parts ? t('parts of a text that look different ({n})', { n: p.parts }) : '', n.turned ? t('rotated or indented text ({n})', { n: n.turned }) : '', n.heavy ? t('thick or double borders, which are thin here ({n})', { n: n.heavy }) : ''].filter(Boolean)
  if (list.length) findings.push({ code: 'look-dropped', sheet, message: t('Of the look of “{sheet}”, these do not come along (cells): {list}.', { sheet, list: list.join(', ') }) })
}

/** Resolve a relationship id against a `.rels` part. */
export function relTargets(xml: string): Map<string, { target: string; type: string }> {
  const out = new Map<string, { target: string; type: string }>()
  for (const r of elements(xml, 'Relationship')) {
    const id = attr(r.a, 'Id')
    const target = attr(r.a, 'Target')
    if (id && target) out.set(id, { target, type: attr(r.a, 'Type') ?? '' })
  }
  return out
}

/** What a workbook has that is no cell, and that dash does not carry: by what its parts are said to be (`[Content_Types].xml`), wherever
 *  they lie: openpyxl puts the notes in `xl/comments/comment1.xml`. By their usual place too, for a file that does not say. */
function leftBehind(names: readonly string[], text: (n: string) => string | undefined): XlsxFinding[] {
  const types = text('[Content_Types].xml') ?? '', said = new Map([...elements(types, 'Override')].map((o) => [(attr(o.a, 'PartName') ?? '').replace(/^\//, '').toLowerCase(), attr(o.a, 'ContentType') ?? '']))
  const byEnd = new Map([...elements(types, 'Default')].map((o) => [(attr(o.a, 'Extension') ?? '').toLowerCase(), attr(o.a, 'ContentType') ?? '']))
  const typeOf = (x: string): string => said.get(x.toLowerCase()) ?? byEnd.get(x.slice(x.lastIndexOf('.') + 1).toLowerCase()) ?? ''
  const n = (type: RegExp, place: RegExp): string[] => names.filter((x) => /^xl\//i.test(x) && !/\/_rels\//.test(x) && (type.test(typeOf(x)) || place.test(x))), out: XlsxFinding[] = [], say = (many: number, message: string): void => { if (many) out.push({ code: 'part-dropped', message }) }
  say(n(/vbaProject$/i, /^xl\/vbaProject\.bin$/i).length, t('Macros of this workbook do not come along. dash has none.'))
  const pivots = n(/\.pivotTable\+xml$/i, /^xl\/pivotTables\/[^/]+\.xml$/i).length; say(pivots, t('Pivot tables come in as the cells they fill, with the numbers they had last: {n}.', { n: pivots }))
  const slicers = n(/\.(?:slicer|timeline)\+xml$/i, /^xl\/(?:slicers|timelines)\/[^/]+\.xml$/i).reduce((k, x) => k + [...elements(text(x) ?? '', 'slicer'), ...elements(text(x) ?? '', 'timeline')].length, 0); say(slicers, t('Slicers and timelines do not come along: {n}.', { n: slicers }))
  say(n(/\.(?:connections|queryTable)\+xml$/i, /^xl\/(?:connections\.xml|queryTables\/)/i).length, t('Connections to other data do not come along. The cells keep what they had last.'))
  const pictures = n(/^image\//i, /^xl\/media\/[^/]+$/i).length; say(pictures, t('Pictures do not come along: {n}.', { n: pictures }))
  // (what is written in one would be missing without a word. In a Fallback is what an older Excel shows in place of a slicer.)
  const forms = (xml: string): number => [...elements(xml, 'sp')].length, old = (xml: string): number => [...elements(xml, 'Fallback')].reduce((k, f) => k + forms(f.body), 0)
  const shapes = n(/\.drawing\+xml$/i, /^xl\/drawings\/drawing[^/]*\.xml$/i).reduce((k, x) => { const xml = text(x) ?? ''; return k + forms(xml) - old(xml) }, 0); say(shapes, t('Shapes and text boxes do not come along, nor what is written in them: {n}.', { n: shapes }))
  return out
}

/** a link of a worksheet: the cells it is on, and where it leads; null: where dash does not go (a place in the workbook, a file) */
interface FoundLink { top: number; left: number; bottom: number; right: number; href: string | null }
function readLinks(xml: string, rels: string | undefined): FoundLink[] {
  const out: FoundLink[] = [], block = element(xml, 'hyperlinks')
  if (!block) return out
  const to = rels ? relTargets(rels) : new Map<string, { target: string }>()
  for (const h of elements(block.body, 'hyperlink')) {
    const ref = attr(h.a, 'ref') ?? '', r = parseRange(ref.includes(':') ? ref : `${ref}:${ref}`), href = safeLink(unescapeXml(to.get(attr(h.a, 'id') ?? '')?.target ?? '')), at = attr(h.a, 'location')
    if (!r) continue
    out.push({ top: r.from.row, left: r.from.col, bottom: r.to.row, right: r.to.col, href: href && at && !href.includes('#') ? safeLink(`${href}#${unescapeXml(at)}`) ?? href : href })
  }
  return out
}

// --- notes ----------------------------------------------------------------------

/** as much as a cell of Excel's holds */
const LONGEST_NOTE = 32_767
export interface CellNote { row: number; col: number; text: string }

/** The notes of a worksheet: the old kind in its own part, and a thread (which that part repeats, with a word on old versions of
 *  Excel before it) as one text, who said what. */
function readNotes(partPath: string, rels: string | undefined, text: (n: string) => string | undefined, people: ReadonlyMap<string, string>): { notes: CellNote[]; threads: number } {
  const at = new Map<string, string>(), threads = new Map<string, string[]>()
  for (const r of rels ? relTargets(rels).values() : []) {
    const xml = /\/(?:comments|threadedComment)$/.test(r.type) ? text(resolvePart(partPath, r.target)) : undefined
    if (!xml) continue
    if (r.type.endsWith('/comments')) for (const c of elements(xml, 'comment')) at.set(attr(c.a, 'ref') ?? '', [...elements(c.body.replace(/<(?:[\w.-]+:)?rPh[\s>][\s\S]*?<\/(?:[\w.-]+:)?rPh>/g, ''), 't')].map((x) => unescapeXml(x.body)).join(''))
    else for (const c of elements(xml, 'threadedComment')) {
      const ref = attr(c.a, 'ref') ?? '', who = people.get(attr(c.a, 'personId') ?? '') ?? '', said = unescapeXml(element(c.body, 'text')?.body ?? '')
      threads.set(ref, [...(threads.get(ref) ?? []), who ? `${who}: ${said}` : said])
    }
  }
  for (const [ref, l] of threads) at.set(ref, l.join('\n'))
  return { threads: threads.size, notes: [...at].flatMap(([ref, said]) => { const p = parseRef(ref), s = said.replace(/\r\n?/g, '\n').slice(0, 32_767); return p && s.trim() ? [{ row: p.row, col: p.col, text: s }] : [] }) }
}

/** …onto what was read of the worksheet. `up`: so many rows above a dataset's values are not in it. How many have no cell here. */
function setNotes(read: TableSheet | CanvasSheet, notes: readonly CellNote[], up: number): number {
  let left = 0
  if (read.kind === 'canvas') { for (const n of notes) { const k = `${colToLetters(n.col)}${n.row + 1}`; read.cells[k] = { ...read.cells[k], note: n.text } } return left }
  const rids = read.rids.flatMap(([a, n]) => Array.from({ length: n }, (_, i) => a + i))
  for (const n of notes) {
    const c = read.columns[n.col], rid = rids[n.row - up]
    if (!c || rid === undefined) { left++; continue }
    const k = `${c.id}:${rid}`, cells = (read.cells ??= {})
    cells[k] = { ...cells[k], note: n.text }
  }
  return left
}

/** Notes as Excel has them: the texts, and the old drawing without which it does not show them. */
function notesXml(l: readonly CellNote[], block: number): { comments: string; vml: string } {
  const by = [...l].sort((a, b) => a.row - b.row || a.col - b.col)
  return {
    comments: `${DECL}<comments xmlns="${MAIN_NS}"><authors><author></author></authors><commentList>` +
      by.map((n) => `<comment ref="${colToLetters(n.col)}${n.row + 1}" authorId="0"><text><r><t xml:space="preserve">${escapeXml(n.text.slice(0, LONGEST_NOTE))}</t></r></text></comment>`).join('') + '</commentList></comments>',
    vml: '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">' +
      `<o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${Array.from({ length: Math.ceil((l.length + 1) / 1024) }, (_, i) => block + i).join(',')}"/></o:shapelayout><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>` +
      by.map((n, i) => {
        const lines = n.text.split('\n').reduce((k, x) => k + 1 + Math.floor(x.length / 28), 0), high = Math.min(20, Math.max(4, lines + 1)), top = Math.min(Math.max(0, n.row - 1), SHEET_MAX_ROWS - high - 1), left = Math.min(n.col + 1, SHEET_MAX_COLS - 3)
        return `<v:shape id="_x0000_s${block * 1024 + 1 + i}" type="#_x0000_t202" style="position:absolute;margin-left:80pt;margin-top:5pt;width:144pt;height:${high * 15}pt;z-index:${i + 1};visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto"><v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox>` +
          `<x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${left}, 15, ${top}, 2, ${left + 2}, 60, ${top + high}, 4</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>${n.row}</x:Row><x:Column>${n.col}</x:Column></x:ClientData></v:shape>`
      }).join('') + '</xml>',
  }
}

/** so many cells are looked at for links; a small file can claim any number of them */
const LINK_WORK = 300_000

/** A link stays on a spreadsheet's cell. A dataset has them by the column, when what it says is where it leads. How many did not stay. */
function setLinks(read: TableSheet | CanvasSheet, links: readonly FoundLink[]): number {
  let left = 0, work = 0
  if (read.kind === 'canvas') {
    for (const l of links) {
      let kept = false
      if (l.href) for (let r = l.top; r <= l.bottom && work < LINK_WORK; r++) for (let c = l.left; c <= l.right && work < LINK_WORK; c++) {
        work++
        const k = `${colToLetters(c)}${r + 1}`, cell = read.cells[k]
        if (cell) { cell.link = l.href; kept = true }
      }
      if (!kept) left++
    }
    return left
  }
  const by = new Map<number, { n: number; to: Set<string> }>()
  for (const l of links) {
    if (!l.href || work + l.right - l.left >= LINK_WORK) { left++; continue }
    for (let c = l.left; c <= l.right; c++) { work++; const e = by.get(c) ?? { n: 0, to: new Set() }; e.n++; e.to.add(uri(l.href)); by.set(c, e) }
  }
  for (const [c, { n: many, to }] of by) {
    const col = read.columns[c], n = read.rids.reduce((x, [, y]) => x + y, 0)
    const vals = col && (col.type === 'text' || col.type === 'enum') && !col.kind ? Array.from({ length: n }, (_, i) => readCell(read.data[col.id], i)).filter((v) => typeof v === 'string' && v.trim() !== '') : []
    const kind = (['url', 'email'] as const).find((k) => vals.length && vals.every((v) => { const h = safeHref(k, v); return h !== null && to.has(uri(h)) }))
    if (kind) { col.kind = kind; col.type = 'text' } else left += many
  }
  return left
}

/** Join an OPC part path with a relationship target (which may be relative). */
export function resolvePart(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const dir = base.includes('/') ? base.slice(0, base.lastIndexOf('/') + 1) : ''
  const parts = (dir + target).split('/')
  const out: string[] = []
  for (const p of parts) {
    if (p === '.' || p === '') continue
    if (p === '..') out.pop()
    else out.push(p)
  }
  return out.join('/')
}

// --- one worksheet's cells -------------------------------------------------------

interface RawCell {
  /** 0-based */
  row: number
  col: number
  /** the raw `t` attribute: s | str | b | e | inlineStr | d | (absent = number) */
  t: string
  /** style index into cellXfs */
  s: number
  /** the `<v>` text, already unescaped */
  v: string
  /** inline or shared string text, when the value is a string */
  text?: string
  /** formula source WITHOUT a leading `=` */
  f?: string
  /** …as the workbook has it, where `f` is spelled as dash reads it (xlsxlive.ts) */
  said?: string
  /** an ARRAY formula's range (`<f t="array" ref="C1:C3">`) — a legacy
   *  Ctrl+Shift+Enter block or an Excel 365 dynamic array. See `formulaGate`. */
  array?: string
}

/**
 * Pull every cell out of a worksheet part.
 *
 * SHARED FORMULAS are expanded here, and they are why `translateCellFormula` is
 * imported rather than reimplemented. Excel writes a group of identical
 * formulas once — `<f t="shared" si="0" ref="B2:B99">A2*2</f>` on the master
 * and `<f t="shared" si="0"/>` on the other 97 — and a reader that ignores the
 * followers imports one formula and 97 bare numbers. The translation from the
 * master to each follower is exactly a fill-down, which cellformula.ts already
 * does correctly (including leaving `$`-pinned references alone).
 */
function readSheetCells(xml: string, shared: string[] & { parts?: Set<number> }): {
  /** cells whose text has parts that look different */
  parts: number
  cells: RawCell[]; merges: string[]; maxCol: number; widths: Map<number, number>
  validations: RawValidation[]; pane: { rows: number; cols: number }
  /** 0-based row → height in px, for rows the author sized by hand */
  heights: Map<number, number>
  /** …of rows that Excel made higher for what is in them */
  fits: Map<number, number>
  /** cells with a style and nothing else — a bordered blank in a form. Capped
   *  at `CELL_FORMAT_BUDGET`: only the spreadsheet import reads them. */
  styled: Array<{ row: number; col: number; s: number }>
} {
  const cells: RawCell[] = []
  let parts = 0
  const heights = new Map<number, number>(), fits = new Map<number, number>()
  const styled: Array<{ row: number; col: number; s: number }> = []
  const merges: string[] = []
  const validations: RawValidation[] = []
  const widths = new Map<number, number>()
  let maxCol = -1

  const masters = new Map<string, { f: string; row: number; col: number }>()

  const data = element(xml, 'sheetData')
  for (const row of elements(data ? data.body : xml, 'row')) {
    const rAttr = Number(attr(row.a, 'r') ?? NaN)
    // A row the author SIZED (`customHeight="1"`). Excel's `ht` is in points;
    // dash's row heights are pixels, at 96 dpi a point is 4/3 of one.
    const ht = Number(attr(row.a, 'ht') ?? NaN)
    const byHand = attr(row.a, 'customHeight') === '1' || attr(row.a, 'customHeight') === 'true'
    if ((byHand || ht > 15.75) && Number.isFinite(ht) && ht > 0 &&
      Number.isFinite(rAttr) && rAttr >= 1 && rAttr <= SHEET_MAX_ROWS) {
      ;(byHand ? heights : fits).set(rAttr - 1, Math.max(4, Math.min(800, Math.round(ht * 4 / 3))))
    }
    let cursor = -1
    for (const c of elements(row.body, 'c')) {
      const ref = attr(c.a, 'r')
      const pos = ref ? parseRef(ref) : null
      // A `<c>` may legally omit `r`, in which case it is the next column along.
      const col = pos ? pos.col : cursor + 1
      const rowIdx = pos ? pos.row : (Number.isFinite(rAttr) ? rAttr - 1 : 0)
      cursor = col
      if (col > maxCol) maxCol = col

      const t = attr(c.a, 't') ?? ''
      const s = Number(attr(c.a, 's') ?? 0) || 0
      const vEl = element(c.body, 'v')
      let v = vEl ? unescapeXml(vEl.body) : ''
      let text: string | undefined

      if (t === 's') {
        const i = Number(v)
        text = shared[i] ?? ''
        if (shared.parts?.has(i)) parts++
        v = ''
      } else if (t === 'inlineStr') {
        let str = ''
        const is = element(c.body, 'is')
        for (const tEl of elements(is ? is.body : c.body, 't')) str += unescapeXml(tEl.body)
        text = str
        if (is && inParts(is.body)) parts++
      } else if (t === 'str' || t === 'e') {
        text = v
      }

      let f: string | undefined
      let array: string | undefined
      const fEl = element(c.body, 'f')
      if (fEl) {
        const kind = attr(fEl.a, 't') ?? ''
        const si = attr(fEl.a, 'si')
        // `_xlfn.LET` → `LET`, `_xlpm.x` → `x` — but only where dash computes
        // the function as Excel does; `_xlfn.XLOOKUP` keeps its prefix, and
        // so its cached value (xlfn.ts `XLFN_LIVE`)
        const body = fromXlsxFormula(unescapeXml(fEl.body), XLFN_LIVE)
        if (kind === 'shared' && si !== undefined) {
          if (body) {
            masters.set(si, { f: body, row: rowIdx, col })
            f = body
          } else {
            const m = masters.get(si)
            // A follower whose master we have not seen is unrecoverable — the
            // file is out of order or damaged. Dropping the formula (and
            // keeping the cached value) loses less than inventing one.
            if (m) f = translateCellFormula(`=${m.f}`, rowIdx - m.row, col - m.col).slice(1)
          }
        } else if (kind !== 'dataTable' && body) {
          f = body
          if (kind === 'array') array = (attr(fEl.a, 'ref') ?? '').replace(/\$/g, '') || `${colToLetters(col)}${rowIdx + 1}`
        }
      }

      // A cell with neither a value nor a formula is styling only.
      if (v === '' && text === undefined && f === undefined) {
        if (s > 0 && styled.length < CELL_FORMAT_BUDGET) styled.push({ row: rowIdx, col, s })
        continue
      }
      cells.push({ row: rowIdx, col, t, s, v, text, f, ...(array ? { array } : {}) })
    }
  }

  for (const m of elements(xml, 'mergeCell')) {
    const ref = attr(m.a, 'ref')
    if (ref) merges.push(ref)
  }
  for (const c of elements(xml, 'col')) {
    const min = Number(attr(c.a, 'min') ?? NaN)
    const max = Number(attr(c.a, 'max') ?? NaN)
    const w = Number(attr(c.a, 'width') ?? NaN)
    if (!Number.isFinite(min) || !Number.isFinite(w)) continue
    // Excel's width is in "characters of the default font"; dash's is pixels.
    // 7px per character + 5px of padding is the conversion Excel documents.
    const px = Math.round(w * 7 + 5)
    // Clamped to Excel's own last column: `max="99999999"` in a hostile file
    // was otherwise a loop of a hundred million map writes.
    const hi = Math.min(Number.isFinite(max) ? max : min, SHEET_MAX_COLS)
    for (let i = Math.max(1, min); i <= hi; i++) widths.set(i - 1, px)
  }
  for (const dv of elements(xml, 'dataValidation')) {
    const sqref = attr(dv.a, 'sqref')
    if (!sqref) continue
    const f = (n: 'formula1' | 'formula2'): string | undefined => {
      const el = element(dv.body, n)
      return el ? unescapeXml(el.body) : undefined
    }
    validations.push({
      sqref,
      type: attr(dv.a, 'type') ?? 'none',
      operator: attr(dv.a, 'operator') ?? 'between',
      allowBlank: attr(dv.a, 'allowBlank') === '1',
      // NOTE THE INVERSION, which is the single most-misread attribute in the
      // whole schema: `showDropDown="1"` HIDES the in-cell dropdown. Excel's
      // own UI checkbox is "In-cell dropdown" and the file stores its
      // NEGATION, so a reader that takes the name at face value ships every
      // list rule with its arrow switched the wrong way round.
      hideDropdown: attr(dv.a, 'showDropDown') === '1',
      errorStyle: attr(dv.a, 'errorStyle') ?? 'stop',
      free: /^(0|false)$/.test(attr(dv.a, 'showErrorMessage') ?? (attr(dv.a, 'errorStyle') === undefined ? '0' : '1')),
      error: attr(dv.a, 'error'),
      f1: f('formula1'),
      f2: f('formula2'),
    })
  }
  // FROZEN PANES. `state` matters: a SPLIT pane is a scroll position two panes
  // share and dash has no such thing, while a FROZEN one is the header pinned
  // where the reader can see it, which dash does have (`sheet.frozen`). Only
  // the frozen kind is read; a split is a view the reader re-makes in a second.
  let pane = { rows: 0, cols: 0 }
  const pv = element(xml, 'pane')
  if (pv) {
    const st = attr(pv.a, 'state') ?? ''
    if (st === 'frozen' || st === 'frozenSplit') {
      const n = (k: string): number => {
        const v = Number(attr(pv.a, k) ?? 0)
        return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0
      }
      pane = { rows: n('ySplit'), cols: n('xSplit') }
    }
  }
  return { cells, parts, merges, maxCol, widths, validations, pane, heights, fits, styled }
}

// --- data validation ----------------------------------------------------------
//
// Excel's `<dataValidation>` is dash's `DataRule` (model.ts, datavalid.ts) with
// three differences that have to be handled rather than assumed away, because
// each one is a silent wrong answer if it is not:
//
//   1. `showDropDown` is INVERTED (see above).
//   2. `errorStyle` defaults to `stop`. dash's `on` defaults to `warn`, and
//      that is not a translation bug — dash's reject is a keyboard-only
//      refusal (datavalid.ts's header explains why a reject that runs on apply
//      is a divergence under collaboration), so `stop` maps to `reject` and
//      means slightly less than it did. It is still the closer of the two.
//   3. A validation covers a RANGE. On a dataset that range has to become a
//      COLUMN, because a dataset's rule lives on its column — so a rule over
//      part of a column is WIDENED to the whole one, and that is reported.
//      Widening is the safe direction here: it marks more cells than Excel
//      circled, and marking never changes a value.
//
// An operator dash cannot express (`notBetween`, `equal`, `notEqual`) is
// DROPPED with a finding rather than approximated. `greaterThan` and
// `lessThan` are kept as inclusive bounds and reported, because off by one at
// the boundary is a small, stated loss and losing the rule entirely is a
// larger one.

interface RawValidation {
  sqref: string
  type: string
  operator: string
  allowBlank: boolean
  hideDropdown: boolean
  errorStyle: string
  /** it offers values and refuses nothing: Excel does not even warn */
  free: boolean
  error?: string
  f1?: string
  f2?: string
}

/** The inline list Excel writes: `"Open,Won,Lost"` — quoted, comma separated.
 *  A RANGE reference (`$H$1:$H$5`) is a different feature dash has no answer
 *  for; the caller reports it rather than importing an empty list. */
function inlineList(f1: string | undefined): string[] | null {
  if (!f1) return null
  const s = f1.trim()
  if (!(s.startsWith('"') && s.endsWith('"') && s.length >= 2)) return null
  return s.slice(1, -1).replace(/""/g, '"').split(',').map((x) => x.trim()).filter(Boolean)
}

/** A bound, as dash stores one. Dates arrive as serials and go in as ISO, so
 *  the panel shows `2026-03-01` rather than `46082`. */
function dvBound(raw: string | undefined, isDate: boolean, epoch1904: boolean): number | string | undefined {
  if (raw === undefined) return undefined
  const s = raw.trim().replace(/^=/, '')
  if (s === '') return undefined
  const n = Number(s)
  if (!Number.isFinite(n)) return s          // DATE(2026,1,1) and friends: verbatim
  if (!isDate) return n
  return serialToIso(n, epoch1904) ?? n
}

/**
 * One `<dataValidation>` as a dash rule, plus what could not be carried.
 * `null` means nothing worth storing came out of it.
 */
function toDataRule(
  v: RawValidation, epoch1904: boolean,
): { rule: DataRule | null; lost?: string } {
  const on = v.errorStyle === 'stop' && !v.free ? 'reject' : 'warn'
  const base: Pick<DataRule, 'blank' | 'on' | 'message' | 'whole'> = {
    ...(v.allowBlank ? {} : { blank: false as const }),
    on: on as 'reject' | 'warn',
    ...(v.error ? { message: v.error } : {}),
  }
  if (v.type === 'list') {
    const list = inlineList(v.f1)
    if (!list?.length) {
      return { rule: null, lost: t('its list of values points at other cells ({ref}), and dash needs the values written out', { ref: v.f1 ?? '—' }) }
    }
    return { rule: { kind: 'list', list, ...(v.hideDropdown ? { noDropdown: true } : {}), ...base } }
  }
  if (v.type === 'custom') {
    return v.f1
      ? { rule: { kind: 'formula', formula: v.f1, ...base } }
      : { rule: null }
  }
  const kind = v.type === 'whole' || v.type === 'decimal' ? 'number'
    : v.type === 'date' ? 'date'
      : v.type === 'textLength' ? 'textLength' : null
  if (!kind) return { rule: null }
  const isDate = kind === 'date'
  const a = dvBound(v.f1, isDate, epoch1904)
  const b = dvBound(v.f2, isDate, epoch1904)
  if (v.type === 'whole') {
    // (for these, "greater than 5" is "6 or more", and nothing is lost by it)
    base.whole = true
    if (v.operator === 'greaterThan' && Number.isInteger(a)) return { rule: { kind, min: Number(a) + 1, ...base } }
    if (v.operator === 'lessThan' && Number.isInteger(a)) return { rule: { kind, max: Number(a) - 1, ...base } }
  }
  switch (v.operator) {
    case 'between':
      return { rule: { kind, ...(a !== undefined ? { min: a } : {}), ...(b !== undefined ? { max: b } : {}), ...base } }
    case 'greaterThanOrEqual':
      return { rule: { kind, ...(a !== undefined ? { min: a } : {}), ...base } }
    case 'lessThanOrEqual':
      return { rule: { kind, ...(a !== undefined ? { max: a } : {}), ...base } }
    case 'greaterThan':
      return {
        rule: { kind, ...(a !== undefined ? { min: a } : {}), ...base },
        lost: t('“greater than {v}” became “{v} or more”, because dash’s limits include the boundary value', { v: v.f1 ?? '' }),
      }
    case 'lessThan':
      return {
        rule: { kind, ...(a !== undefined ? { max: a } : {}), ...base },
        lost: t('“less than {v}” became “{v} or less”, because dash’s limits include the boundary value', { v: v.f1 ?? '' }),
      }
    default:
      return { rule: null, lost: t('dash has no “{op}” test', { op: v.operator }) }
  }
}

/** Column index → rule, from every `<dataValidation>` on the sheet. */
function validationsByColumn(
  raws: readonly RawValidation[], epoch1904: boolean, sheetName: string,
  lastRow: number, findings: XlsxFinding[],
): Map<number, DataRule> {
  const out = new Map<number, DataRule>()
  for (const v of raws) {
    if (v.type === 'none' || v.type === '') continue
    const { rule, lost } = toDataRule(v, epoch1904)
    // `sqref` is SPACE SEPARATED and may name several ranges.
    const refs = v.sqref.trim().split(/\s+/).filter(Boolean)
    const boxes = refs.map((r) => refBox(r.replace(/\$/g, ''))).filter((b): b is NonNullable<typeof b> => !!b)
    if (!boxes.length) continue
    if (!rule) {
      findings.push({
        code: 'data-validation', sheet: sheetName,
        message: t('A data validation rule on {range} of “{sheet}” was not imported: {why}. The cells keep their values, but nothing checks them.', {
          range: v.sqref, sheet: sheetName,
          why: lost ?? t('dash has no equivalent of its “{type}” test', { type: v.type }),
        }),
      })
      continue
    }
    let widened = false
    for (const b of boxes) {
      // Rows 2..lastRow is the whole data body. Anything narrower has to widen
      // to the column, because a dataset's rule belongs to the column.
      if (b.top > 1 || (lastRow > 1 && b.bottom < lastRow - 1)) widened = true
      for (let ci = b.left; ci <= b.right; ci++) out.set(ci, rule)
    }
    if (widened || lost) {
      const parts: string[] = []
      if (widened) parts.push(t('it covered {range} and now applies to the whole column, because in dash a rule belongs to the column', { range: v.sqref }))
      if (lost) parts.push(lost)
      findings.push({
        code: 'data-validation', sheet: sheetName,
        message: t('A data validation rule on “{sheet}” changed on the way in: {why}.', { sheet: sheetName, why: parts.join('; ') }),
      })
    }
  }
  return out
}

// --- the Excel table (ListObject) --------------------------------------------
//
// AN xlsx TABLE IS A dash DATASET, and docs/dash-sheet-kinds.md worked the
// mapping out before this code existed: an ordinary worksheet is cell-typed, a
// `ListObject` is COLUMN-typed — named columns, a header row, a calculated
// column, and a totals row driven by a PROPERTY (`totalsRowFunction="sum"`)
// rather than by a formula somebody typed. That is dash's dataset described in
// Microsoft's own schema, so `totals: {value:'sum'}` is a translation and not
// a compromise.
//
// WHY IT IS THE CONSEQUENTIAL ONE. Without this, Excel's totals row imports as
// an ordinary data row: sorting `pipeline.xlsx` by Value descending puts the
// row labelled "Total", holding 869,050, at the TOP of the deals. It is also
// caught by filters and counted by aggregates. A total that sorts into the
// middle of the data is not a cosmetic loss — it is a wrong number in every
// view built on the sheet.
//
// WHAT IS NOT TAKEN FROM THE TABLE. Its autofilter state (dash's filters are
// the reader's, not the document's), its style name, and its calculated
// columns: an Excel calculated column is written into every cell as an
// ordinary formula, so it arrives through the ordinary formula path with the
// ordinary liveness gate, which is where the judgement about what dash can
// evaluate belongs.

interface XlsxTable {
  /** the whole table, header and totals included, 0-based sheet coordinates */
  box: { top: number; left: number; bottom: number; right: number }
  headerRows: number
  totalsRows: number
  /** column index (sheet coordinates) → what its totals cell says */
  totals: Map<number, string>
  /** column index → the label Excel put in the totals row ("Total") */
  labels: Map<number, string>
  /** the headings, left to right */
  columns: string[]
  name: string
}

/** Excel's totals functions, in dash's words. `countNums` is Excel's COUNT and
 *  `count` is its COUNTA; dash has one count, so both land on it and the
 *  difference (whether text counts) is stated nowhere because dash's count
 *  already answers the question the column's type asks. */
const TOTALS_FN: Record<string, 'sum' | 'avg' | 'count' | 'min' | 'max'> = {
  sum: 'sum', average: 'avg', count: 'count', countNums: 'count', min: 'min', max: 'max',
}

function readTable(xml: string): XlsxTable | null {
  const t = element(xml, 'table')
  if (!t) return null
  const ref = attr(t.a, 'ref')
  const box = ref ? refBox(ref.replace(/\$/g, '')) : null
  if (!box) return null
  const num = (k: string, dflt: number): number => {
    const v = Number(attr(t.a, k) ?? NaN)
    return Number.isFinite(v) ? v : dflt
  }
  const totals = new Map<number, string>()
  const labels = new Map<number, string>(), columns: string[] = []
  const block = element(t.body, 'tableColumns')
  let i = 0
  for (const c of elements(block ? block.body : t.body, 'tableColumn')) {
    const fn = attr(c.a, 'totalsRowFunction')
    const label = attr(c.a, 'totalsRowLabel')
    columns.push((attr(c.a, 'name') ?? '').replace(/_x000([aAdD])_/g, (_, x: string) => (x.toLowerCase() === 'a' ? '\n' : '\r')))
    if (fn && fn !== 'none') totals.set(box.left + i, fn)
    if (label) labels.set(box.left + i, label)
    i++
  }
  return {
    box,
    // `headerRowCount` defaults to 1 and `totalsRowCount` to 0 — the schema's
    // defaults, and taking them the other way round either eats a row of data
    // or leaves the total in it.
    headerRows: num('headerRowCount', 1),
    totalsRows: num('totalsRowCount', 0),
    totals,
    labels,
    columns,
    name: attr(t.a, 'displayName') ?? attr(t.a, 'name') ?? 'a table',
  }
}

// --- typing a column ---------------------------------------------------------

type Kind = 'blank' | 'text' | 'number' | 'money' | 'percent' | 'date' | 'time' | 'bool' | 'error'

/** What ONE cell is, given the workbook's styles. The only place a cell's type
 *  is decided; everything downstream aggregates these. */
function kindOf(c: RawCell, styles: Styles): Kind {
  if (c.t === 'e') return 'error'
  if (c.t === 'b') return 'bool'
  if (c.t === 's' || c.t === 'str' || c.t === 'inlineStr') return c.text ? 'text' : 'blank'
  if (c.t === 'd') return 'date' // ISO-in-the-file, an ECMA-376 2nd-edition thing
  if (c.v === '') return 'blank'
  const code = styles.xf[c.s] ?? ''
  const f = classifyFormat(code)
  return f === 'text' ? 'text' : f === 'number' ? 'number' : f
}

/** The four families that are genuinely different KINDS OF DATA, as opposed to
 *  different ways of displaying a number. money/percent/number differ only in
 *  presentation; date and text differ in what the value IS. */
const familyOf = (k: Kind): 'numeric' | 'date' | 'bool' | 'text' | 'blank' =>
  k === 'blank' ? 'blank'
    : k === 'date' ? 'date'
      : k === 'bool' ? 'bool'
        : k === 'number' || k === 'money' || k === 'percent' ? 'numeric'
          : 'text'

/** import.ts's threshold, and the same reasoning: a column that is 90% one
 *  thing has 10% mess in it, which is reported; a column that is 60% one thing
 *  is not one thing. */
const CONSENSUS = 0.9

interface ColumnPlan {
  type: ColumnType
  /** cells that will not survive the chosen type, and become blank */
  failed: number
  /** no family reached consensus: imported as text, and SAID SO */
  ambiguous?: string
  /** the format code the majority of cells carried, kept as `Column.format` */
  format?: string
  /** date cells carried a time of day */
  hasTime?: boolean
}

function planColumn(cells: Array<RawCell | undefined>, styles: Styles): ColumnPlan {
  const present = cells.filter((c): c is RawCell => !!c && kindOf(c, styles) !== 'blank')
  if (!present.length) return { type: 'text', failed: 0 }

  const kinds = present.map((c) => kindOf(c, styles))
  const fam = new Map<string, number>()
  for (const k of kinds) fam.set(familyOf(k), (fam.get(familyOf(k)) ?? 0) + 1)

  let bestFam = 'text'
  let bestN = 0
  for (const [f, n] of fam) if (n > bestN) { bestFam = f; bestN = n }

  if (bestN / present.length < CONSENSUS) {
    return {
      type: 'text',
      failed: 0,
      ambiguous: `${[...fam].map(([f, n]) => `${n} ${f}`).join(', ')} — no single type covers the column`,
    }
  }

  // The format code the winning family mostly carries, so `Column.format` keeps
  // the author's chosen presentation instead of dash inventing one.
  const codes = new Map<string, number>()
  present.forEach((c, i) => {
    if (familyOf(kinds[i]) !== bestFam) return
    const code = styles.xf[c.s] ?? ''
    if (code && code !== 'General') codes.set(code, (codes.get(code) ?? 0) + 1)
  })
  let format: string | undefined
  let topN = 0
  for (const [code, n] of codes) if (n > topN) { topN = n; format = code }

  const failed = present.length - bestN
  if (bestFam === 'date') {
    return { type: 'date', failed, format, hasTime: !!format && formatHasTime(format) }
  }
  if (bestFam === 'bool') return { type: 'bool', failed }
  // Hours past a day, or a format that counts them: numbers, or 25:36 would be 1:36 (a time of day is all that text can say)
  if (bestFam === 'text' && kinds.every((k) => k === 'time') && present.some((c) => Number(c.v) >= 1 || Number(c.v) < 0 || ELAPSED.test(styles.xf[c.s] ?? ''))) return { type: 'number', failed: 0, format }
  if (bestFam === 'text') return { type: 'text', failed: 0 }

  // numeric: money vs percent vs number is a DISPLAY choice over the same
  // stored value, so the majority wins and nothing can be lost by getting it
  // wrong beyond a currency sign.
  const sub = new Map<Kind, number>()
  present.forEach((_, i) => {
    if (familyOf(kinds[i]) !== 'numeric') return
    sub.set(kinds[i], (sub.get(kinds[i]) ?? 0) + 1)
  })
  let type: ColumnType = 'number'
  let n = 0
  for (const [k, count] of sub) if (count > n) { n = count; type = k as ColumnType }
  return { type, failed, format }
}

/** Coerce one cell into the column's chosen type. `null` means it would not go. */
function coerceCell(
  c: RawCell | undefined, plan: ColumnPlan, styles: Styles, epoch1904: boolean,
): { v: unknown; lost: boolean; leap1900: boolean } {
  if (!c) return { v: null, lost: false, leap1900: false }
  const k = kindOf(c, styles)
  if (k === 'blank') return { v: null, lost: false, leap1900: false }
  const num = () => (c.v === '' ? NaN : Number(c.v))

  switch (plan.type) {
    case 'date': {
      if (k === 'date' && c.t === 'd') return { v: c.text ?? c.v, lost: false, leap1900: false }
      if (k !== 'date') return { v: null, lost: true, leap1900: false }
      const n = num()
      const iso = serialToIso(n, epoch1904, !!plan.hasTime && n % 1 !== 0)
      return { v: iso, lost: iso === null, leap1900: !epoch1904 && Math.floor(n) === 60 }
    }
    case 'bool': {
      if (k === 'bool') return { v: c.v === '1' || c.v.toLowerCase() === 'true', lost: false, leap1900: false }
      const n = num()
      if (n === 0 || n === 1) return { v: n === 1, lost: false, leap1900: false }
      return { v: null, lost: true, leap1900: false }
    }
    case 'text':
      // Everything has a string form, so nothing is ever lost to a text column.
      // An error cell keeps its code (`#DIV/0!`) — that IS what the cell says.
      if (k === 'text' || k === 'error') return { v: c.text ?? c.v, lost: false, leap1900: false }
      if (k === 'bool') return { v: c.v === '1' ? 'TRUE' : 'FALSE', lost: false, leap1900: false }
      if (k === 'date') {
        const iso = serialToIso(num(), epoch1904)
        return { v: iso ?? c.v, lost: false, leap1900: false }
      }
      if (k === 'time') return { v: num() >= 1 || num() < 0 ? shownCode(num(), '[h]:mm:ss')?.text ?? c.v : clock(num() % 1), lost: false, leap1900: false }
      return { v: c.v, lost: false, leap1900: false }
    default: {
      // number / money / percent — all stored as the plain number Excel holds.
      // PERCENT IS NOT MULTIPLIED: Excel stores 15% as 0.15 and so does dash.
      if (familyOf(k) !== 'numeric' && k !== 'time') return { v: null, lost: true, leap1900: false }
      const n = num()
      return { v: Number.isFinite(n) ? n : null, lost: !Number.isFinite(n), leap1900: false }
    }
  }
}

// --- defined names --------------------------------------------------------
//
// `=SUM(RentCells)/B5`, where `RentCells` is a `<definedName>` in workbook.xml.
//
// WHY THIS SECTION EXISTS, AND IT IS NOT "names are nice to have". Before it,
// a bare identifier was the ONE class of formula the liveness gate let through
// by accident, and it is the class that loses data: dash imported
// `SUM(RentCells)/B5` LIVE, the grid painted `#NAME?` in red, and the 0.61
// Excel had computed — the number the cell was FOR — was gone. The gate
// screened for a `!`, a `[` and unknown function names; a bare word is none of
// the three. See `liveFormula` for the check that closes it.
//
// SO WHAT IS A NAME WORTH KEEPING. dash has `doc.names` now, so the answer is
// no longer "nothing". A definition is imported when it is one of the three
// things dash can hold:
//
//   a NUMBER      `0.2`             → `{ v: 0.2 }`
//   a TEXT        `"North"`         → `{ v: 'North' }`
//   a RANGE       `Summary!$B$2:$B$4` → `{ ref: … }`, row-shifted below
//
// and it is DROPPED, with a finding, when it is anything else: a formula
// (`OFFSET(…)`), a multi-area reference, or a spelling dash cannot reach
// (`TAX1` is a cell address, so a name spelled that way would sit in the file
// and never once be consulted — `validateDefinedName` is the refusal).
//
// AN UNQUALIFIED REF IS DROPPED, which looks harsh and is not. dash's names
// are workbook-scoped (model.ts), so `$B$2:$B$4` with no sheet on it means a
// different range on every tab, and there is no sheet to row-shift it against
// either. Excel does not write one; a hand-made file that does gets told.
//
// `_xlnm.*` (Print_Area, Print_Titles, _FilterDatabase) are VIEW state, not
// names anybody writes in a formula, and are skipped in silence.

/**
 * How many cells of one sheet may carry imported appearance.
 *
 * A dash cell override is a sparse overlay entry keyed `<colId>:<rid>`, so it
 * is the right shape for the ragged few per cent of a sheet that differ and
 * the wrong shape for a workbook whose author selected every cell and pressed
 * a colour. 20,000 entries is a few hundred KB of document for paint; past it
 * the values still all arrive and the finding says the styling did not.
 */
const CELL_FORMAT_BUDGET = 20_000

/** What the import decided about the workbook's names. */
interface NameImport {
  names: Record<string, DefinedName>
  /**
   * The spellings, lower-cased, that a live formula may mention: those whose
   * SUBSTITUTION would itself survive the gate: `TaxRate` = 0.2 is `(0.2)`, and
   * `RentCells` is `Summary!$B$2:$B$4` where Summary comes in too.
   */
  live: Set<string>
  /** by sheet: a name of that sheet alone → what it is called here */
  own: Map<string, Map<string, string>>
}

/** Why a name was refused — English, translated where it is used. */
const NAME_REFUSED: Record<NameProblem, string> = {
  empty: 'it has no name',
  shape: 'its spelling can’t be used in a formula (letters, digits, “_” and “.” only, starting with a letter)',
  cellshaped: 'it is spelled like a cell address, so a formula would read the cell instead',
  taken: 'another name is already spelled that way',
}

/** A single cell or range, sheet-qualified. Deliberately not multi-area:
 *  `Sheet1!$A$1,Sheet1!$C$1` is two ranges and dash's `ref` is one. */
const QUALIFIED_REF =
  /^(?:'(?:[^']|'')+'|[A-Za-z_\\][A-Za-z0-9_.\\ ]*)!(?:\$?[A-Za-z]{1,3}\$?[1-9]\d*(?::\$?[A-Za-z]{1,3}\$?[1-9]\d*)?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}|\$?[1-9]\d*:\$?[1-9]\d*)$/
const BARE_REF = /^\$?[A-Za-z]{1,3}\$?[1-9]\d*(?::\$?[A-Za-z]{1,3}\$?[1-9]\d*)?$/
const NUM_LITERAL = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/
const STR_LITERAL = /^"(?:[^"]|"")*"$/

/**
 * A worksheet's print elements → `sheet.pageSetup` fields (pagesetup.ts holds
 * the mapping; this is only the scan). Each element is looked for at most once
 * and they sit at the END of the part, after `<sheetData>`, so the scan starts
 * there rather than walking every cell a second time.
 */
function readPrintSetupXml(xml: string): PageSetup {
  const at = xml.search(/<\/(?:[A-Za-z0-9_.-]+:)?sheetData\s*>/)
  const tail = at >= 0 ? xml.slice(at) : ''
  const head = at >= 0 ? xml.slice(0, Math.min(at, 4096)) : xml.slice(0, 4096)
  const plain = (e: { a: Attrs } | undefined): Record<string, string> | undefined => {
    if (!e) return undefined
    const o: Record<string, string> = {}
    for (const [k, v] of e.a) o[k.replace(/^.*:/, '')] = v
    return o
  }
  const fitPr = element(head, 'pageSetUpPr')
  const hf = element(tail, 'headerFooter')
  const oh = hf ? element(hf.body, 'oddHeader') : undefined
  const of = hf ? element(hf.body, 'oddFooter') : undefined
  return pageSetupFromXl({
    pageSetup: plain(element(tail, 'pageSetup')),
    printOptions: plain(element(tail, 'printOptions')),
    pageMargins: plain(element(tail, 'pageMargins')),
    fitToPage: !!fitPr && /^(1|true)$/.test(attr(fitPr.a, 'fitToPage') ?? ''),
    oddHeader: oh ? unescapeXml(oh.body) : undefined,
    oddFooter: of ? unescapeXml(of.body) : undefined,
  })
}

/** What is printed of each sheet, and the rows that stand on every page: names of Excel's own that belong to one sheet. By the sheet's
 *  place in the workbook. `more`: said in part only (a second area, columns that repeat). */
function readPrintNames(wbXml: string): Map<number, { setup: PageSetup; more: boolean }> {
  const out = new Map<number, { setup: PageSetup; more: boolean }>(), block = element(wbXml, 'definedNames')
  for (const d of block ? elements(block.body, 'definedName') : []) {
    const name = (attr(d.a, 'name') ?? '').trim(), at = Number(attr(d.a, 'localSheetId') ?? NaN)
    if (!/^_xlnm\.Print_(?:Area|Titles)$/i.test(name) || !Number.isInteger(at)) continue
    const body = unescapeXml(d.body).trim(), got = printNameToField(name, body), was = out.get(at) ?? { setup: {}, more: false }
    // (a comma inside a sheet's name is none between two parts)
    const parts = body.replace(/'(?:[^']|'')*'/g, '').split(',').length
    if (/#REF!/i.test(body)) continue
    out.set(at, { setup: { ...was.setup, ...got }, more: was.more || !got || parts > 1 })
  }
  return out
}

/** The workbook's `<definedNames>`, as far as dash can carry them. */
function readDefinedNames(wbXml: string, findings: XlsxFinding[], sheets: readonly string[]): NameImport {
  const names: Record<string, DefinedName> = {}
  const live = new Set<string>()
  const own = new Map<string, Map<string, string>>()
  const block = element(wbXml, 'definedNames')
  if (!block) return { names, live, own }
  const known = new Set(sheets.map((s) => s.toLowerCase()))
  // A name may belong to one sheet (`localSheetId`), and then two sheets may each have a
  // `Total`. dash's names are the workbook's, so all but the first get a name of their own,
  // and a name of the whole workbook keeps its spelling whichever comes first in the file.
  const seen = new Map<string, number>(), defs = [...elements(block.body, 'definedName')]
  const local = (d: { a: Attrs }): boolean => sheets[Number(attr(d.a, 'localSheetId') ?? NaN)] !== undefined

  for (const d of [...defs.filter((x) => !local(x)), ...defs.filter(local)]) {
    let raw = (attr(d.a, 'name') ?? '').trim()
    if (!raw || raw.toLowerCase().startsWith('_xlnm')) continue // (Excel's own: `readPrintNames`, `filterXml`)
    const body = respell(unescapeXml(d.body).trim().replace(/^=/, '').trim(), '', { sheets })
    const at = sheets[Number(attr(d.a, 'localSheetId') ?? NaN)], times = seen.get(raw.toLowerCase()) ?? 0
    seen.set(raw.toLowerCase(), times + 1)
    if (times && at !== undefined) {
      const was = raw
      for (let i = times + 1; i === times + 1 || seen.has(raw.toLowerCase()); i++) raw = `${was}_${i}`
      seen.set(raw.toLowerCase(), 1)
      const m = own.get(at.toLowerCase()) ?? new Map<string, string>()
      own.set(at.toLowerCase(), m.set(was.toLowerCase(), raw))
    }
    const drop = (why: string): void => {
      findings.push({
        code: 'defined-name',
        message: t('The name “{name}” was not imported: {why}. Formulas that used it show the value Excel last calculated, with the formula text kept beside it.', { name: raw, why }),
      })
    }
    const problem = validateDefinedName(raw, names)
    if (problem) { drop(t(NAME_REFUSED[problem])); continue }
    if (!body) { drop(t('it defines nothing')); continue }

    let def: DefinedName | undefined
    if (NUM_LITERAL.test(body)) def = { v: Number(body) }
    else if (STR_LITERAL.test(body)) def = { v: body.slice(1, -1).replace(/""/g, '"') }
    else if (QUALIFIED_REF.test(body)) def = { ref: body }
    else if (BARE_REF.test(body)) {
      drop(t('it points at {ref} without naming a sheet, and a dash name has to mean one thing across the whole workbook', { ref: body }))
      continue
    } else {
      drop(t('it is defined as “{def}”, which is not a number, a piece of text or a single range', { def: body }))
      continue
    }
    names[raw] = def
    const text = nameText(def)
    if (text !== undefined && liveFormula(text, undefined, { sheets: known, tables: new Set() }).ok) live.add(raw.toLowerCase())
  }
  return { names, live, own }
}

/**
 * Move every name's `ref` by the rows its sheet lost on the way in.
 *
 * A dataset's row 1 is the first DATA row: the header, and any blank
 * letterhead rows above it, are not rows dash has. So `Summary!$B$2:$B$4`
 * written against Excel's numbering points one row too low here, and pointing
 * a name at the wrong rows is the same silent wrong number the formula shift
 * exists to prevent — this is that shift, for the other kind of reference.
 */
function shiftNamesForImport(
  names: Record<string, DefinedName>, drops: Map<string, number>,
): void {
  for (const [sheet, drop] of drops) {
    if (drop <= 0) continue
    for (const def of Object.values(names)) {
      if (typeof def.ref !== 'string') continue
      const was = def.ref
      def.ref = shiftRefsForInsert(was, 'row', 0, -drop, { on: sheet })
      if (readsOf(was, '').some((r) => r.sheet === sheet.toLowerCase() && !r.whole && r.r0 < drop)) def.xlsx = { now: def.ref, was }
    }
  }
}

/**
 * Put an import's names into a document — the caller's half of
 * `XlsxImportOpts.names`, in one line, so no caller has to work out the
 * collision rule for itself.
 *
 * A NAME ALREADY IN THE DOCUMENT WINS. Importing a second workbook must not
 * silently repoint `TaxRate` at the new file's rate: every formula in the
 * document that used it would change its answer, all at once, with nothing on
 * screen having been edited. The skipped spellings come back so the caller can
 * say so.
 *
 * Returns the names that were NOT installed because the document already had
 * them; an empty array is the ordinary case.
 */
export function installNames(
  doc: DashDoc, names: Record<string, DefinedName> | undefined,
): string[] {
  if (!names || !Object.keys(names).length) return []
  const have = doc.names ?? {}
  const taken = new Set(Object.keys(have).map((k) => k.toLowerCase()))
  const skipped: string[] = []
  const next: Record<string, DefinedName> = { ...have }
  for (const [k, d] of Object.entries(names)) {
    if (taken.has(k.toLowerCase())) { skipped.push(k); continue }
    next[k] = d
  }
  doc.names = next
  return skipped
}

/** `Sales[Amount]` → `Sales_2[Amount]`, by a map of lower-cased names. */
const renameTables = (src: string, to: ReadonlyMap<string, string>): string => (src.includes('[') ? mapStructured(src, (n, _spec, text) => { const x = to.get(n.toLowerCase()); return x ? x + text.slice(n.length) : text }) : src)

/**
 * The import, for a workbook that already has a sheet or a name called the same. Its formulas
 * mean ITS `Data!A1` and ITS `TaxRate`, so those are renamed on the way in, wherever they are
 * written. (A formula goes by names, and the first sheet of a name would have answered.)
 */
function besideOwn(doc: DashDoc, sheets: DashDoc['sheets'], names?: Record<string, DefinedName>): { sheets: DashDoc['sheets']; names?: Record<string, DefinedName> } {
  const low = (s: string): string => s.toLowerCase()
  const ownTabs = new Set(doc.sheets.map((s) => low(s.name))), ownWords = new Set(Object.keys(doc.names ?? {}).map(low))
  const incoming = Object.keys(names ?? {})
  const calledIn = (l: DashDoc['sheets']): string[] => l.flatMap((s) => (s.kind === 'table' && typeof (s as TableSheet).tableName === 'string' ? [(s as TableSheet).tableName!] : []))
  const ownTables = new Set(calledIn(doc.sheets).map(low))
  if (!sheets.some((s) => ownTabs.has(low(s.name))) && !incoming.some((k) => ownWords.has(low(k))) && !calledIn(sheets).some((n) => ownTables.has(low(n)) || ownTabs.has(low(n)))) return { sheets, names }
  const tabs = new Set([...ownTabs, ...sheets.map((s) => low(s.name))]), words = new Set([...ownWords, ...incoming.map(low)])
  const free = (taken: Set<string>, spell: (i: number) => string): string => {
    let i = 2
    while (taken.has(low(spell(i)))) i++
    taken.add(low(spell(i)))
    return spell(i)
  }
  const moved = new Map<string, string>(), called = new Map<string, string>(), tables = new Map<string, string>()
  const spots = new Set([...tabs, ...ownTables, ...calledIn(sheets).map(low)])
  for (const n of calledIn(sheets)) if (ownTables.has(low(n)) || ownTabs.has(low(n))) tables.set(low(n), free(spots, (i) => `${n}_${i}`))
  for (const s of sheets) if (ownTabs.has(low(s.name))) moved.set(s.name, free(tabs, (i) => `${s.name} (${i})`))
  for (const k of incoming) if (ownWords.has(low(k))) called.set(low(k), free(words, (i) => `${k}_${i}`))
  const fix = (src: string): string => {
    let f = src
    for (const [a, b] of moved) f = renameSheetRefs(f, a, b)
    if (tables.size) f = renameTables(f, tables)
    return called.size ? mapNames(f, (w) => called.get(low(w)) ?? w) : f
  }
  /** A formula kept as Excel wrote it may name another file, which stays, or a stack of sheets, renamed at both ends. */
  const fixKept = (src: string): string => {
    const held: string[] = [], hold = (x: string): string => `"\u0002${held.push(x) - 1}"`
    const renamed = (n: string): string => [...moved].find(([a]) => low(a) === low(n))?.[1] ?? n
    const f = src.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*\[(?:[^']|'')*'![\p{L}\p{N}_.$]+(?::[\p{L}\p{N}_.$]+)?|\[[^\]]*\][\p{L}\p{N}_.]*![\p{L}\p{N}_.$]+(?::[\p{L}\p{N}_.$]+)?|(?<![!$\p{L}\p{N}_.'])(?:'((?:[^':]|'')+):((?:[^':]|'')+)'|([\p{L}\p{N}_.]+):([\p{L}\p{N}_.]+))!/gu,
      (m, qa?: string, qb?: string, a?: string, b?: string) => {
        const from = qa?.replace(/''/g, "'") ?? a, to = qb?.replace(/''/g, "'") ?? b
        if (from === undefined || to === undefined) return hold(m)
        const x = `${renamed(from)}:${renamed(to)}`
        return `${hold(x === `${from}:${to}` ? m.slice(0, -1) : `'${x.replace(/'/g, "''")}'`)}!`
      })
    return fix(f).replace(/"\u0002(\d+)"/g, (_, i: string) => held[Number(i)] ?? '')
  }
  const copy = structuredClone(sheets)
  for (const s of copy) {
    s.name = moved.get(s.name) ?? s.name
    for (const c of Object.values((s as CanvasSheet).cells ?? {}) as Array<{ f?: string; xlsxF?: string }>) {
      if (typeof c?.f === 'string') c.f = fix(c.f)
      if (typeof c?.xlsxF === 'string') c.xlsxF = fixKept(c.xlsxF)
    }
    if (s.kind === 'table' && (s as TableSheet).tableName) (s as TableSheet).tableName = tables.get(low((s as TableSheet).tableName!)) ?? (s as TableSheet).tableName
  }
  const out: Record<string, DefinedName> = {}
  for (const [k, d] of Object.entries(names ?? {})) out[called.get(low(k)) ?? k] = typeof d.ref === 'string' ? { ...d, ref: fix(d.ref), ...(d.xlsx ? { xlsx: { now: fix(d.xlsx.now), was: fix(d.xlsx.was) } } : {}) } : d
  return { sheets: copy, ...(names ? { names: out } : {}) }
}

/**
 * An import as ONE EDIT: its sheets and its names. Both import doors pushed the
 * sheets onto the document and repainted, which no live session could see, so
 * the others never got them. Undo takes the import back.
 */
export function importPatches(doc: DashDoc, sheets: DashDoc['sheets'], names?: Record<string, DefinedName>): Patch[] {
  const fit = besideOwn(doc, sheets, names)
  sheets = fit.sheets
  const bag = { names: doc.names } as DashDoc
  installNames(bag, fit.names)
  return [
    ...sheets.map((sheet): Patch => ({ op: 'setSheet', id: sheet.id, sheet })),
    ...(bag.names && bag.names !== doc.names ? [{ op: 'setDocProps', props: { names: bag.names } } as Patch] : []),
  ]
}

// --- formulas ------------------------------------------------------------------

const FN_SET = new Set(FUNCTIONS.map((f) => f.toUpperCase()))
const CALL_RE = /([A-Za-z][A-Za-z0-9_.]*)\s*\(/g

/** Words that are values in a formula, not names: nothing defines them and
 *  nothing needs to. */
const LITERAL_WORDS = new Set(['TRUE', 'FALSE'])

/**
 * Can dash make this formula LIVE, or must it stay a number with the source
 * recorded beside it?
 *
 * Four ways it cannot, and the first is the dangerous one:
 *
 *   1. A SHEET QUALIFIER (`Sheet2!A1`, `'Q1 data'!B7`). a1.ts deliberately
 *      leaves the name before `!` alone — but the `A1` AFTER it is then read as
 *      a reference on THIS sheet, so `Sheet2!A1` would silently resolve against
 *      the wrong sheet's column A. That is a wrong number wearing a right
 *      number's clothes, which is the one outcome this codebase refuses.
 *   2. AN EXTERNAL OR STRUCTURED REFERENCE (`[1]Sheet!A1`, `Table1[Amount]`).
 *      The data it names is not in the file.
 *   3. A FUNCTION dash does not implement. VLOOKUP, INDEX/MATCH, XLOOKUP and
 *      the rest would evaluate to `#NAME?` — visible, not silent, but a grid
 *      full of `#NAME?` where numbers used to be is not an import, it is a
 *      demolition.
 *   4. A BARE IDENTIFIER THAT RESOLVES TO NOTHING. `=SUM(RentCells)/B5` has no
 *      `!`, no `[` and no unknown function in it, so for a long time it sailed
 *      through all three checks above and landed LIVE — and `RentCells` is a
 *      `<definedName>`, which dash did not import, so the cell that had held
 *      Excel's 0.61 painted `#NAME?` in red. The message this module prints
 *      elsewhere on the same screen promises the opposite in as many words:
 *      *a live formula dash cannot evaluate would replace real numbers with
 *      #NAME?*. That was the hole, and it was the only one that DESTROYED a
 *      value rather than merely declining to compute one.
 *
 *      `known` closes it without the blunt answer of refusing every word.
 *      Names now exist in dash (`doc.names`), so a word the workbook defines
 *      AND the import carried — and whose substitution would itself pass this
 *      gate — is allowed through; every other word fails, keeps the cached
 *      value and takes a `formula-not-live` finding, exactly as `SUBTOTAL`
 *      does. `mapNames` is the lexer rather than a regex of our own because it
 *      already knows the four places a word is not a name: inside a string, in
 *      front of a `(`, after a `!`, and where the word is really a cell
 *      address (`B5`, `TAX1`).
 *
 * In all four cases the cached VALUE is kept (so the sheet still reads
 * correctly) and the formula text is preserved on the override under `xlsxF`,
 * which is an additive field: nothing in dash reads it yet, the format promises
 * it survives (PLATFORM §3), and the export half below writes it back out. That
 * is what makes xlsx → dash → xlsx not lose someone's model.
 */
export function liveFormula(
  src: string, known: ReadonlySet<string> = new Set(), reach: Reach = NOWHERE,
): { ok: true } | { ok: false; why: string; fn?: string; name?: string; inexact?: string } {
  const far = unreachable(src.replace(/#REF!/g, '#N/A'), reach.sheets, reach.tables)
  if (far === 'sheet') return { ok: false, why: 'it points at a sheet this import does not have' }
  if (far === 'table') return { ok: false, why: 'it uses an external or table reference' }
  // A quoted literal can contain anything, and so can a sheet's or a column's name.
  src = withoutTables(src)
  const bare = src.replace(/"[^"]*"/g, '""').replace(/'(?:[^']|'')*'!/g, '')
  // `x` in `LET(x, 2, x*3)` is the formula's own name, not the workbook's —
  // and `f(4)` in `LET(f, LAMBDA(…), f(4))` calls it rather than a function.
  const bound = /\b(?:LET|LAMBDA)\s*\(/i.test(bare) ? boundNames(src) : undefined
  CALL_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = CALL_RE.exec(bare))) {
    const fn = m[1].toUpperCase()
    // `_xlfn.XLOOKUP` an import left prefixed: dash has XLOOKUP, but not all
    // of it (xlfn.ts `XLFN_LIVE`), so the finding names it as inexact
    const plain = fn.replace(/^XLFN\.(?:_XLWS\.)?/, '')
    if (plain !== fn && FN_SET.has(plain)) return { ok: false, why: `dash's ${plain}() is not yet exactly Excel's`, inexact: plain }
    if (!FN_SET.has(fn) && !bound?.has(fn.toLowerCase())) return { ok: false, why: `dash has no ${fn}() yet`, fn }
  }
  // `VLOOKUP(A1,B:C,2,)` — an empty argument that Excel reads as 0 and dash
  // would not (formula.ts `EMPTY_ARG_OK`). Excel's value stays.
  const empty = /,\s*[,)]|\(\s*,/.test(bare) ? emptyArgumentTo(src) : null
  if (empty) return { ok: false, why: `dash does not read an empty argument to ${empty}() yet`, inexact: empty }
  // The fourth check. `mapNames` offers exactly the words that are neither a
  // reference, a call, nor part of somebody else's syntax; the walk is only
  // reading, so every word goes back unchanged.
  let unknown: string | undefined
  mapNames(src, (w) => {
    if (unknown === undefined && !LITERAL_WORDS.has(w.toUpperCase()) && !known.has(w.toLowerCase()) &&
      !bound?.has(w.toLowerCase())) {
      unknown = w
    }
    return w
  })
  if (unknown !== undefined) {
    return {
      ok: false,
      why: `it uses the name ${unknown}, which this workbook defines somewhere dash could not follow`,
      name: unknown,
    }
  }
  return { ok: true }
}

/**
 * `liveFormula`, plus the one refusal that is about the CELL rather than the
 * text: an ARRAY formula (`<f t="array" ref="C1:C3">`). Its body can be
 * perfectly ordinary (`A1:A3*B1:B3`), but Excel evaluates it as a block whose
 * covered cells hold the results — a legacy Ctrl+Shift+Enter range or a 365
 * spill. Made live as a plain formula, the anchor shows `#SPILL!` against the
 * covered cells' cached constants (which never recompute), and a re-export
 * without `t="array"` changes what Excel computes. So it stays Excel's: the
 * cached values, the source in `xlsxF`, the block in `xlsxArray`, and the
 * export writes the same `<f t="array">` back.
 */
function formulaGate(c: RawCell, ctx: SheetCtx, grid: boolean): ReturnType<typeof liveFormula> & { array?: true } {
  const box = c.array ? refBox(c.array) : null
  // Only a spreadsheet has room for the cells an array fills; and a block here holds so many.
  if (c.array && (!box || (box.right > box.left || box.bottom > box.top) && (!grid || (box.right - box.left + 1) * (box.bottom - box.top + 1) > 10_000))) return { ok: false, why: 'it is an array formula', array: true }
  return liveFormula(c.f ?? '', ctx.liveNames, ctx.reach)
}

/** What a formula of an import may point at, lower-cased: its sheets and its Excel tables. */
interface Reach { sheets: ReadonlySet<string>; tables: ReadonlySet<string> }
const NOWHERE: Reach = { sheets: new Set(), tables: new Set() }

/** What Excel stored as a cell's result. */
function storedOf(c: RawCell): Stored {
  if (c.t === 'e') return { e: (c.text ?? c.v).toUpperCase() }
  if (c.t === 'b') return { b: c.v === '1' || c.v.toLowerCase() === 'true' }
  if (c.t === 'str' || c.t === 's' || c.t === 'inlineStr') return { s: c.text ?? c.v }
  const n = c.v === '' ? NaN : Number(c.v)
  return Number.isFinite(n) ? { n } : null
}

// --- import --------------------------------------------------------------------

export interface XlsxImportOpts {
  /** Provenance, written into `steps[0]`. */
  source?: string
  at?: string
  /** Sheet id prefix; ids are `${prefix}-1`, `${prefix}-2`, … */
  idPrefix?: string
  /** Override the header-row decision instead of letting it be inferred. */
  header?: boolean
  /**
   * WHICH row is the header, 0-based within the sheet's used range — the
   * answer `header` cannot give, because "has one or hasn't" is not the
   * question a report with a spanning title over its header row asks. Beats
   * both `header` and the inference below. Data starts on the row after it.
   */
  headerRow?: number
  /**
   * THE CALLER PROMISES TO INSTALL `result.names` INTO `doc.names`.
   *
   * Names are opt-in rather than always-on because the liveness gate trusts
   * them: with this set, `=B4*TaxRate` is imported LIVE, and if the name table
   * never reaches the document that live formula paints `#NAME?` over the
   * number Excel computed — the precise damage the gate exists to prevent. So
   * the default is off and safe (every name-using formula keeps its cached
   * value and says so), and a caller that wires the table up says so here.
   */
  names?: boolean
  /**
   * WHAT KIND OF SHEET A WORKSHEET BECOMES (docs/DECISIONS.md, 2026-12-21).
   *
   *   'dataset'  every worksheet is a dataset — the original behaviour, and
   *              the default of this FUNCTION so every existing caller and rig
   *              means what it always meant.
   *   'auto'     what both import DOORS pass (the menu and the drop). A
   *              worksheet lands as a dataset only when it IS one clean table
   *              — see `cleanTable` — and as a spreadsheet (`kind: 'canvas'`)
   *              otherwise, with its cells where Excel had them, formulas live
   *              in place, formats, widths, heights and frozen panes.
   *   'grid'     every worksheet that can be a spreadsheet is one.
   *
   * A worksheet that is one Excel TABLE (ListObject) and nothing else keeps the
   * dataset path — that is what a ListObject is — unless it is filtered, or a
   * formula reads what a dataset has no row for; and so does one with more
   * than `GRID_CELL_LIMIT` cells, which is the volume the dataset kind is for.
   */
  layout?: 'dataset' | 'auto' | 'grid'
}

/**
 * How many filled cells a worksheet may have and still land as a spreadsheet.
 *
 * A spreadsheet stores one JSON object per cell (`CanvasCell`), the right shape
 * for a model and the wrong one for a 300,000-row extract, which the dataset
 * kind holds as typed columns (docs/dash-sheet-kinds.md: "Bad at 100k rows").
 * Past this the worksheet is a dataset whatever `layout` says, and the import
 * says so.
 */
const GRID_CELL_LIMIT = 200_000

const blank = (s: string): boolean => s.trim() === ''


/**
 * Read a .xlsx into dash sheets.
 *
 * Throws only for a container we cannot open at all (`ZipError`, or a package
 * with no workbook part). Everything else is a FINDING: a workbook that is
 * partly readable should open, with the parts we could not read named, rather
 * than refusing wholesale — the person has the file and needs what is in it.
 */
export async function importXlsx(
  bytes: Uint8Array, opts: XlsxImportOpts = {},
): Promise<XlsxImportResult> {
  const parts = await readZip(bytes).catch((e: unknown) => {
    if (!(e instanceof ZipLimitError)) throw e
    throw new ZipError(e.limit === 'total'
      ? t('It holds more than 256 MB once unpacked, which is more than dash opens. In Excel, save the sheets you need as a workbook of their own.')
      : t('It is not packed the way a spreadsheet program packs a workbook. Such files can be made to do harm, so it was not opened.'))
  })
  const dec = new TextDecoder()
  const text = (name: string): string | undefined => {
    const b = parts.get(name)
    return b ? dec.decode(b) : undefined
  }

  // The workbook part is found through the package relationships, never
  // assumed to be `xl/workbook.xml`. It usually is; Numbers and a few
  // generators put it elsewhere, and the cost of doing this properly is four
  // lines.
  const rootRels = text('_rels/.rels')
  let wbPath = 'xl/workbook.xml'
  if (rootRels) {
    for (const r of relTargets(rootRels).values()) {
      if (r.type.endsWith('/officeDocument')) { wbPath = resolvePart('', r.target); break }
    }
  }
  const wbXml = text(wbPath)
  if (!wbXml) throw new ZipError('this .xlsx has no workbook part — it is not a spreadsheet package')

  const wbRels = text(resolvePart(wbPath, `_rels/${wbPath.split('/').pop()}.rels`))
  const rels = wbRels ? relTargets(wbRels) : new Map()

  let sharedPath = ''
  let stylesPath = ''
  for (const r of rels.values()) {
    if (r.type.endsWith('/sharedStrings')) sharedPath = resolvePart(wbPath, r.target)
    else if (r.type.endsWith('/styles')) stylesPath = resolvePart(wbPath, r.target)
  }
  const people = new Map<string, string>()
  for (const r of rels.values()) if (/\/person$/.test(r.type)) for (const x of elements(text(resolvePart(wbPath, r.target)) ?? '', 'person')) people.set(attr(x.a, 'id') ?? '', unescapeXml(attr(x.a, 'displayName') ?? ''))
  const shared = readSharedStrings(text(sharedPath) ?? '')
  const styles = readStyles(text(stylesPath) ?? '')

  // THE FOUR-YEAR BUG. `date1904` is one attribute and there is no other clue
  // in the file; assuming 1900 shifts every date in a Mac-authored workbook by
  // 1,462 days, silently, and the numbers still look like dates.
  const pr = element(wbXml, 'workbookPr')
  const d1904 = pr ? (attr(pr.a, 'date1904') ?? '') : ''
  const epoch1904 = d1904 === '1' || d1904.toLowerCase() === 'true'

  const findings: XlsxFinding[] = []

  // Names are read BEFORE the sheets, because the liveness gate needs to know
  // which words a formula may mention; their refs are row-shifted AFTER, once
  // every sheet has said how many rows it dropped on the way in.
  const nameFindings: XlsxFinding[] = []
  const order = [...elements(wbXml, 'sheet')].map((s, i) => attr(s.a, 'name') ?? `Sheet ${i + 1}`)
  const nameImport = readDefinedNames(wbXml, nameFindings, order)
  const carryNames = opts.names === true
  if (carryNames) {
    findings.push(...nameFindings)
  } else {
    const listed = Object.keys(nameImport.names)
    const total = listed.length + nameFindings.length
    if (total) {
      const list = `${listed.slice(0, 4).join(', ')}${listed.length > 4 ? ', …' : ''}`
      findings.push({
        code: 'defined-name',
        message: total === 1
          ? (listed.length
            ? t('This workbook defines a name ({list}) that this import doesn’t bring in. Formulas that used it show the value Excel last calculated, with the formula text kept beside it.', { list })
            : t('This workbook defines a name that this import doesn’t bring in. Formulas that used it show the value Excel last calculated, with the formula text kept beside it.'))
          : (listed.length
            ? t('This workbook defines {n} names ({list}) that this import doesn’t bring in. Formulas that used them show the value Excel last calculated, with the formula text kept beside it.', { n: total, list })
            : t('This workbook defines {n} names that this import doesn’t bring in. Formulas that used them show the value Excel last calculated, with the formula text kept beside it.', { n: total })),
      })
    }
  }
  const liveNames: ReadonlySet<string> = carryNames ? nameImport.live : new Set<string>()
  /** sheet name → rows that exist in Excel and do not exist in dash. */
  const drops = new Map<string, number>()

  if (epoch1904) {
    findings.push({
      code: 'date-system',
      message: t('This workbook uses the 1904 date system (from Excel for Mac). Its dates were converted, so they read correctly here.'),
    })
  }

  // Read every worksheet's cells once, first: what a formula may point at, and what must
  // keep its addresses because one does, is a question about all of them.
  const live: LiveCell[] = []
  const spelling: Spelling = { sheets: order, names: carryNames ? nameImport.own : undefined }
  const ahead = new Map<string, { xml: string; partPath: string; parsed: ReturnType<typeof readSheetCells>; tables: string[] }>()
  const tableNames = new Set<string>()
  const readBy = new Map<string, Reads[]>()
  const note = (src: string, self: string): void => { for (const r of readsOf(withoutTables(src), self)) if (r.sheet !== self.toLowerCase()) { const l = readBy.get(r.sheet); if (l) l.push(r); else readBy.set(r.sheet, [r]) } }
  for (const s of elements(wbXml, 'sheet')) {
    const name = attr(s.a, 'name') ?? '', rel = rels.get(attr(s.a, 'id') ?? '')
    const partPath = rel ? resolvePart(wbPath, rel.target) : '', xml = rel && !rel.type.endsWith('/chartsheet') ? text(partPath) : undefined
    if (!xml || !/<(?:[A-Za-z0-9_.-]+:)?sheetData[\s>/]/.test(xml)) continue
    const parsed = readSheetCells(xml, shared), tables: string[] = []
    const sr = text(resolvePart(partPath, `_rels/${partPath.split('/').pop()}.rels`))
    if (sr) for (const rr of relTargets(sr).values()) { const tx = rr.type.endsWith('/table') ? text(resolvePart(partPath, rr.target)) : undefined; if (tx) tables.push(tx) }
    if (tables.length === 1) { const own = readTable(tables[0]); if (own) tableNames.add(own.name.toLowerCase()) }
    for (const c of parsed.cells) if (c.f !== undefined) { const f = c.f; c.f = respell(f, name, spelling); c.said = c.f === respell(f, name, { sheets: order }) ? f : c.f; note(c.f, name) }
    ahead.set(attr(s.a, 'id') ?? '', { xml, partPath, parsed, tables })
  }
  if (carryNames) for (const d of Object.values(nameImport.names)) if (d.ref) note(d.ref, '')
  // An Excel table is a dataset here, and a dataset has no row for its headings or its totals
  // and one type in a column. Where a formula reads those, the sheet comes in cell for cell.
  const cellwise = new Set<string>()
  /** …because the table is filtered, or because there is something on the sheet that is not in it */
  const filteredTable = new Set<string>(), manyFilters = new Set<string>(), around = new Set<string>()
  if (opts.layout === 'auto') {
    const at = new Map<string, TableAt>(), whole = new Set<string>()
    for (const s of elements(wbXml, 'sheet')) {
      const name = attr(s.a, 'name') ?? '', a = ahead.get(attr(s.a, 'id') ?? '')
      for (const x of a?.tables ?? []) { const own = readTable(x); if (own) at.set(own.name.toLowerCase(), { sheet: name, box: own.box, headerRows: own.headerRows, totalsRows: own.totalsRows, columns: own.columns }) }
    }
    const used = new Set<string>()
    if (at.size) for (const a of ahead.values()) for (const c of a.parsed.cells) if (c.f?.includes('[')) mapStructured(c.f, (n, spec, x) => { used.add(n.toLowerCase()); if (/#(?:all|headers|totals)/i.test(spec)) whole.add(n.toLowerCase()); return x })
    for (const s of elements(wbXml, 'sheet')) {
      const name = attr(s.a, 'name') ?? '', a = ahead.get(attr(s.a, 'id') ?? ''), mine = [...at].filter(([, x]) => x.sheet === name)
      if (!a || !mine.length) continue
      const { top, left, bottom, right } = mine[0][1].box
      const filtered = a.tables.filter((x) => element(x, 'filterColumn')), one = filterXml(a.xml, a.tables)
      // (`filterXml` takes the worksheet's own, or else that of the one table that has conditions)
      if (filtered.length && (filtered.length > 1 || !one || one.attr('ref') !== attr(element(filtered[0], 'autoFilter')?.a ?? new Map(), 'ref'))) manyFilters.add(name)
      if (filtered.length || one?.all('filterColumn').length) filteredTable.add(name)
      else if (a.parsed.cells.some((c) => (c.row < top || c.row > bottom || c.col < left || c.col > right) && (c.f !== undefined || !blank(String(gridValue(c, styles, epoch1904).v ?? ''))))) around.add(name)
      if (a.parsed.cells.length > GRID_CELL_LIMIT) continue
      if (filteredTable.has(name) || around.has(name)) { cellwise.add(name); continue }
      const reads = readBy.get(name.toLowerCase()) ?? [], said: XlsxFinding[] = [], was = new Map<string, number>()
      // `=ROW()-1` numbers the rows of many a table
      const counts = a.parsed.cells.some((c) => c.f !== undefined && (/\b(?:ROW|CELL)\s*\(\s*\)/i.test(c.f) || (COUNTS_PLACES.test(c.f) && readsOf(withoutTables(c.f), name).some((r) => r.sheet === name.toLowerCase() && (r.whole || r.r0 <= mine[0][1].box.top)))))
      if (counts) { cellwise.add(name); continue }
      if (!reads.length && !mine.some(([n]) => used.has(n))) continue
      readOneSheet(a.xml, name, 'trial', shared, styles, epoch1904, said, opts, { liveNames: new Set(), drops: was, tables: a.tables, parsed: a.parsed, reach: NOWHERE, live: [] })
      const first = was.get(name) ?? 0, t = mine[0][1], last = t.box.bottom - t.totalsRows
      if (mine.length > 1 || mine.some(([n]) => whole.has(n)) || said.some((f) => ['mixed-types', 'coerce-failed', 'header-row', 'leading-blanks', 'merged-cells'].includes(f.code))
        || reads.some((r) => r.whole || r.r0 < first || (t.totalsRows > 0 && r.r1 > last))) cellwise.add(name)
    }
    const gone = new Map([...at].filter(([, x]) => cellwise.has(x.sheet)))
    for (const n of gone.keys()) tableNames.delete(n)
    if (gone.size) for (const s of elements(wbXml, 'sheet')) for (const c of ahead.get(attr(s.a, 'id') ?? '')?.parsed.cells ?? []) if (c.f?.includes('[')) { const f = tableCells(c.f, attr(s.a, 'name') ?? '', c.row, gone); if (f !== c.f) c.said = c.f = f }
  }
  // A table may be called what another SHEET is called; then its formulas get a name for it that is only its own.
  const calls = new Map<string, string>()
  for (const s of elements(wbXml, 'sheet')) {
    const name = attr(s.a, 'name') ?? '', a = ahead.get(attr(s.a, 'id') ?? ''), own = a?.tables.length === 1 ? readTable(a.tables[0]) : null
    if (!own || !tableNames.has(own.name.toLowerCase()) || !order.some((n) => n !== name && n.toLowerCase() === own.name.toLowerCase())) continue
    let i = 2
    while (tableNames.has(`${own.name}_${i}`.toLowerCase()) || order.some((n) => n.toLowerCase() === `${own.name}_${i}`.toLowerCase())) i++
    calls.set(own.name.toLowerCase(), `${own.name}_${i}`)
    tableNames.add(`${own.name}_${i}`.toLowerCase())
  }
  if (calls.size) for (const a of ahead.values()) for (const c of a.parsed.cells) if (c.f?.includes('[')) { const f = renameTables(c.f, calls); if (f !== c.f) c.said = c.f = f }
  const reach: Reach = { sheets: new Set([...elements(wbXml, 'sheet')].filter((s) => ahead.has(attr(s.a, 'id') ?? '')).map((s) => (attr(s.a, 'name') ?? '').toLowerCase())), tables: tableNames }
  /** Would a formula elsewhere miss the row of headings, which a dataset does not number? */
  const needsHeadings = (name: string, drop: number): boolean => !!readBy.get(name.toLowerCase())?.some((r) => r.whole || r.r0 < drop)

  const sheets: Array<TableSheet | CanvasSheet> = []
  /** charts, for when every sheet they may draw from has been read */
  const found: Array<{ on: string; name: string; at: number; charts: FoundChart[] }> = []
  const became = new Map<string, string>()
  /** rows and columns hidden in Excel: they come in shown, and Excel does not chart them */
  const hid = new Map<string, HiddenCells>()
  const prefix = opts.idPrefix ?? `xl-${Math.floor(Date.now() % 1e8).toString(36)}`
  const usedIds = new Set<string>()
  let n = 0

  const prints = readPrintNames(wbXml)
  let place = -1
  for (const s of elements(wbXml, 'sheet')) {
    place++
    const name = attr(s.a, 'name') ?? `Sheet ${n + 1}`
    const rid = attr(s.a, 'id') ?? ''
    const state = attr(s.a, 'state') ?? ''
    const rel = rels.get(rid)
    if (!rel) {
      findings.push({ code: 'sheet-skipped', sheet: name, message: t('“{sheet}” couldn’t be found inside the file, so it was not imported.', { sheet: name }) })
      continue
    }
    const partPath = resolvePart(wbPath, rel.target)
    const xml = text(partPath)
    if (xml === undefined) {
      findings.push({ code: 'sheet-skipped', sheet: name, message: t('“{sheet}” is listed in the workbook, but its data is missing from the file.', { sheet: name }) })
      continue
    }
    // A chartsheet has no `sheetData` at all.
    if (rel.type.endsWith('/chartsheet') || !/<(?:[A-Za-z0-9_.-]+:)?sheetData[\s>/]/.test(xml)) {
      // …and is a chart as large as the page: it gets a spreadsheet to sit on
      const { charts } = readCharts(partPath, xml, text)
      if (charts.length) found.push({ on: '', name, at: sheets.length, charts: charts.map((c) => ({ ...c, anchor: { ext: [900, 560] } })) })
      else findings.push({ code: 'chart-dropped', sheet: name, message: t('“{sheet}” is a chart sheet with no data of its own, so it was not imported.', { sheet: name }) })
      continue
    }
    if (state === 'hidden' || state === 'veryHidden') {
      findings.push({
        code: 'hidden-sheet', sheet: name,
        message: t('“{sheet}” is hidden in Excel. dash shows it, and so does everybody’s copy of this workbook. An export to Excel hides it again.', { sheet: name }),
      })
    }
    n++
    const id = `${prefix}-${n}`
    usedIds.add(id)
    // An Excel Table (`ListObject`) is reached through the WORKSHEET's own
    // relationships, never by guessing `xl/tables/table1.xml`: a workbook with
    // several tables numbers the parts in creation order, not sheet order.
    const tableXml = ahead.get(rid)?.tables ?? []
    // PAGE SETUP (pagesetup.ts): orientation, paper, scaling, margins, print
    // options and the header/footer, only the fields the file states. Whichever
    // kind of sheet the worksheet lands as, it prints the same.
    const setup = readPrintSetupXml(xml)
    const printed = prints.get(place)
    if (printed) {
      Object.assign(setup, printed.setup)
      if (printed.more) findings.push({ code: 'print-setup', sheet: name, message: t('“{sheet}” prints several areas, or repeats columns, in Excel. dash carries the first area and the rows that repeat.', { sheet: name }) })
    }
    const drawn = readCharts(partPath, xml, text)
    became.set(name.toLowerCase(), id)
    if (drawn.more) findings.push({ code: 'chart-dropped', sheet: name, message: t('Charts not imported from “{sheet}” because dash does not draw their kind: {n}.', { sheet: name, n: drawn.more }) })
    const links = readLinks(xml, text(resolvePart(partPath, `_rels/${partPath.split('/').pop()}.rels`)))
    const guard = element(xml, 'sheetProtection'), shut = !!guard && /^(1|true)$/.test(attr(guard.a, 'sheet') ?? '')
    // (a column or a row that is open in one piece: a million cells to say so of, one by one)
    const wide = shut && [...xml.matchAll(/<(?:[\w.-]+:)?(?:col\s[^<>]*?\sstyle|row\s[^<>]*?\ss)="(\d+)"/g)].some((m) => styles.open?.[Number(m[1])])
    const said = readNotes(partPath, text(resolvePart(partPath, `_rels/${partPath.split('/').pop()}.rels`)), text, people)
    const put = (read: TableSheet | CanvasSheet): void => {
      if (said.notes.length) {
        const lost = setNotes(read, said.notes, drops.get(name) ?? 0)
        if (lost) findings.push({ code: 'part-dropped', sheet: name, message: t('Notes on “{sheet}” that are not kept, because they are not on a value of the dataset: {n}.', { sheet: name, n: lost }) })
      }
      if (said.threads) findings.push({ code: 'notes', sheet: name, message: t('Comments with answers on “{sheet}” are notes here, with who said what: {n}.', { sheet: name, n: said.threads }) })
      if (shut) {
        const why = read.kind === 'table' ? t('it is a dataset here') : wide ? t('whole columns or rows of it are open for changes, which dash cannot say') : ''
        const allow = ALLOWED.filter((k) => /^(0|false)$/.test(attr(guard!.a, k) ?? ''))
        if (!why) (read as { protect?: unknown }).protect = { ...(/^(0|false)$/.test(attr(guard!.a, 'autoFilter') ?? '') ? { filter: true } : {}), ...(allow.length ? { allow } : {}) }
        else if (read.kind === 'canvas') for (const c of Object.values(read.cells)) delete (c as { unlocked?: unknown }).unlocked
        if (why) findings.push({ code: 'protection-dropped', sheet: name, message: t('“{sheet}” is protected in Excel and is not here: {why}.', { sheet: name, why }) })
        else if (allow.length) findings.push({ code: 'protection-kept', sheet: name, message: t('“{sheet}” is protected in Excel, and here too, against changes by mistake. A password is not kept: anybody can take the protection off. Excel allows some changes there all the same, such as formatting or inserting rows; dash does not, and an export says them again.', { sheet: name }) })
        else findings.push({ code: 'protection-kept', sheet: name, message: t('“{sheet}” is protected in Excel, and here too, against changes by mistake. A password is not kept: anybody can take the protection off.', { sheet: name }) })
      }
      const left = links.length ? setLinks(read, links) : 0
      if (left) findings.push({ code: 'link-dropped', sheet: name, message: t('Links on cells of “{sheet}” that are not kept: {n}. dash keeps web and mail addresses, on spreadsheets and in columns of addresses.', { sheet: name, n: left }) })
      const rows = [...xml.matchAll(/<(?:[\w.-]+:)?row\s([^<>]*)>/g)].filter((m) => /\shidden="(?:1|true)"/.test(` ${m[1]}`)).map((m) => Number(/\br="(\d+)"/.exec(m[1])?.[1]) - 1)
      const cs = [...xml.matchAll(/<(?:[\w.-]+:)?col\s([^<>]*)>/g)].filter((m) => /\shidden="(?:1|true)"/.test(` ${m[1]}`)).map((m): [number, number] => [Number(/\bmin="(\d+)"/.exec(m[1])?.[1]) - 1, Number(/\bmax="(\d+)"/.exec(m[1])?.[1]) - 1])
      hid.set(name.toLowerCase(), { rows, cols: cs })
      if (drawn.charts.length) found.push({ on: read.kind === 'canvas' ? id : '', name, at: sheets.length + 1, charts: drawn.charts })
      if (state === 'hidden' || state === 'veryHidden') read.excelState = state
      if (read.kind === 'table') { delete setup.titleRows; delete setup.printArea } // (it prints whole, and its heading on every page)
      if (Object.keys(setup).length) (read as unknown as Record<string, unknown>).pageSetup = setup
      // hidden and grouped rows and columns stay so. A dataset hides columns, not rows.
      if (read.kind === 'canvas') {
        const af = filterXml(xml, tableXml), byHand = readOutlines(xml)
        if (af) {
          // (a row of a group that is folded is not filtered)
          const levels = outlineOf(byHand as CanvasSheet, 'rows').levels, folded = foldedRows(byHand.rowOutline), seen = new Map(parsed.cells.map((c) => [c.row * SHEET_MAX_COLS + c.col, c])), end = parsed.cells.reduce((k, c) => Math.max(k, c.row), 0)
          const at = (r: number, c: number): SeenCell => {
            const raw = seen.get(r * SHEET_MAX_COLS + c), x = raw && gridValue(raw, styles, epoch1904)
            if (!raw || x!.v === undefined) return { v: null, shown: '' }
            const n = kindOf(raw, styles) === 'text' || raw.v === '' ? NaN : Number(raw.v), code = styles.xf[raw.s] ?? '', plain = typeof x!.v === 'number'
            return { v: x!.v, shown: typeof x!.v === 'boolean' || !Number.isFinite(n) ? canvasShown(x as CanvasCell, x!.v) : (code && code !== 'General' ? formatCode(n, code)?.text : null) ?? general(n), ...(Number.isFinite(n) && !plain && typeof x!.v === 'string' ? { n } : {}) }
          }
          const got = filterFromXlsx(af, rows.filter((r) => r >= 0 && !runAt(folded, r)).sort((a, b) => a - b), at, (d) => { const l = serialToIso(d, epoch1904, d % 1 !== 0)?.replace('T', ' '); return l ? (l.endsWith(':00') && l.length > 16 ? l.slice(0, 16) : l) : null }, (d) => (d >= 0 && d < 1 ? clock(d).replace(/^(\d\d:\d\d):00$/, '$1') : null), end, (r) => runAt(levels, r) > 0)
          if (got) {
            Object.assign(read, got.fields)
            if (byHand.rowOutline?.hidden && got.rows.size) byHand.rowOutline = outlineFromXlsx('rows', outlineToXlsx({ ...read, rowOutline: byHand.rowOutline } as CanvasSheet, 'rows').flatMap((e) => (e.hidden ? Array.from({ length: e.last - e.first + 1 }, (_, i) => ({ ...e, first: e.first + i, last: e.first + i, hidden: !got.rows.has(e.first + i) })) : [e])))
            if (!byHand.rowOutline) delete byHand.rowOutline
            const head = (l: number[]): string => l.map((c) => { const x = seen.get(parseRange(String((got.fields.filter as { ref: string }).ref))!.from.row * SHEET_MAX_COLS + c); return `“${(x && String(gridValue(x, styles, epoch1904).v ?? '')) || colToLetters(c)}”` }).join(', ')
            if (got.unknown.length) findings.push({ code: 'filter', sheet: name, message: t('“{sheet}” is filtered by {columns} in a way that dash does not have. The rows stay as Excel hid them, and “Apply again” does not work them out anew.', { sheet: name, columns: head(got.unknown) }) + (got.lost.length ? ` ${t('Back to Excel go the hidden rows, but not the condition on {columns}.', { columns: head(got.lost) })}` : '') })
          }
        }
        Object.assign(read, byHand)
      }
      else {
        for (const [a, b] of cs) read.columns.forEach((c, i) => { if (i >= a && i <= b) c.hidden = true })
        if (read.columns.length && read.columns.every((c) => c.hidden)) for (const c of read.columns) delete c.hidden
        const last = (ahead.get(rid)?.parsed.cells ?? []).reduce((n, c) => Math.max(n, c.row), -1), shown = rows.filter((r) => r <= last).length
        if (shown) findings.push({ code: 'rows-shown', sheet: name, message: t('Rows that were hidden in “{sheet}”: {n}. It is a dataset here, where rows cannot be hidden one by one, so they are shown.', { sheet: name, n: shown }) })
      }
      sheets.push(read)
    }
    const parsed = ahead.get(rid)?.parsed ?? readSheetCells(xml, shared)
    lookLost(parsed, name, styles, findings)
    const layout = opts.layout ?? 'dataset'
    const ctx: SheetCtx = { liveNames, drops, tables: tableXml, parsed, reach, live, shut }
    if (layout === 'dataset' || (tableXml.length && !cellwise.has(name))) {
      if (around.has(name)) findings.push({ code: 'sheet-too-large', sheet: name, message: t('“{sheet}” has {n} filled cells, more than a spreadsheet here holds comfortably, so it came in as a dataset: typed columns built for volume. Cells above, below and beside its Excel table are among the rows, or are missing.', { sheet: name, n: parsed.cells.length }) })
      put(readOneSheet(xml, name, id, shared, styles, epoch1904, findings, opts, ctx))
      continue
    }
    if (parsed.cells.length > GRID_CELL_LIMIT) {
      findings.push({
        code: 'sheet-too-large', sheet: name,
        message: t('“{sheet}” has {n} filled cells, more than a spreadsheet here holds comfortably, so it came in as a dataset: typed columns built for volume.', { sheet: name, n: parsed.cells.length }),
      })
      put(readOneSheet(xml, name, id, shared, styles, epoch1904, findings, opts, ctx))
      continue
    }
    // (a sheet with a chart on it stays one a chart can sit on)
    if (cellwise.has(name)) findings.push({ code: 'table-flattened', sheet: name, message: manyFilters.has(name) ? t('“{sheet}” held a filtered Excel table and more than one filter; a spreadsheet here has one. The same rows are hidden, as if by hand, but the conditions of its tables are gone, here and back in Excel. Its tables no longer grow by themselves.', { sheet: name }) : filteredTable.has(name) ? t('“{sheet}” held a filtered Excel table. It came in as a spreadsheet, so that the same rows are hidden and every cell is where Excel had it. The table no longer grows by itself, and goes back to Excel as a filtered list.', { sheet: name }) : around.has(name) ? t('“{sheet}” held an Excel table and other cells around it. It came in as a spreadsheet, with every cell where Excel had it. The table no longer grows by itself, and goes back to Excel as plain cells.', { sheet: name }) : t('“{sheet}” held an Excel table. It came in as a spreadsheet, with every cell where Excel had it, because formulas count its rows or read its headings, its totals row or a column of mixed values. It no longer grows by itself, and goes back to Excel as plain cells.', { sheet: name }) })
    // (one that is filtered stays as it is seen: a dataset's rows cannot be hidden)
    if (layout === 'auto' && !cellwise.has(name) && !drawn.charts.length && !filterXml(xml, [])?.all('filterColumn').length && looksTabular(parsed)) {
      // The trial: read it as a dataset into SCRATCH findings and drops, and
      // keep that only if the dataset import had nothing to apologise for.
      const trialFindings: XlsxFinding[] = []
      const trialDrops = new Map<string, number>()
      const table = readOneSheet(xml, name, id, shared, styles, epoch1904, trialFindings, opts,
        { ...ctx, drops: trialDrops, live: [] })
      if (cleanTable(table, trialFindings) && !needsHeadings(name, trialDrops.get(name) ?? 0)) {
        findings.push(...trialFindings)
        for (const [k, v] of trialDrops) drops.set(k, v)
        put(table)
        continue
      }
    }
    const looks = /<(?:\w+:)?conditionalFormatting\b/.test(xml) ? readCellRules(xml, styles.dxfs ?? [], (f) => { const said = fromXlsxFormula(f, XLFN_LIVE); return liveFormula(said).ok ? said : null }, styles.dxfLost) : null
    if (looks?.partly) findings.push({ code: 'look-dropped', sheet: name, message: t('Conditional formats of “{sheet}” that look different here: {n}. What does not come along: {why}.', { n: looks.partly, sheet: name, why: looks.lacks.join(', ') }) })
    if (looks?.skipped) findings.push({ code: 'conditional-format', sheet: name, message: t('Conditional formatting rules not imported from “{sheet}”: {n} ({why}). The cells keep their values.', { n: looks.skipped, sheet: name, why: looks.reasons.join(', ') }) })
    put(Object.assign(readGridSheet(parsed, name, id, styles, epoch1904, findings, ctx), looks?.fields))
  }
  if (calls.size) for (const s of sheets) if (s.kind === 'table' && s.tableName) s.tableName = calls.get(s.tableName.toLowerCase()) ?? s.tableName
  // A formula that points into a dataset counts its rows from under the headings, as one on
  // the dataset itself does. Where it reads the headings too, only a result that agrees stays.
  const scope = documentNames(carryNames ? nameImport.names : {}), rowsOn = new Map(sheets.map((s) => [s.name.toLowerCase(), s.kind === 'table' ? s.rids.reduce((n, [, k]) => n + k, 0) : Infinity]))
  for (const [on, drop] of drops) if (drop > 0) for (const c of live) {
    const cell = c.sheet.cells![c.key] as { f: string }
    if (c.sheet.name === on && (/\b(?:ROW|CELL)\s*\(\s*\)/i.test(c.src) || (COUNTS_PLACES.test(c.src) && readsOf(withoutTables(c.src), on).some((r) => r.sheet === on.toLowerCase() && (r.whole || r.r0 < drop))))) c.loose = true
    if (!cell.f.includes('!') && !Object.keys(nameImport.names).length) continue
    const hit = readsOf(expandNames(cell.f.slice(1), scope).expr, '').filter((r) => r.sheet === on.toLowerCase())
    if (!hit.length) continue
    c.far = c.sheet.name !== on
    if (hit.some((r) => r.whole || r.r0 < drop || r.r1 >= drop + rowsOn.get(on.toLowerCase())!)) c.loose = true
    if (cell.f.includes('!')) cell.f = shiftRefsForInsert(cell.f, 'row', 0, -drop, { on, self: c.sheet.name === on ? '' : c.sheet.name })
  }
  if (carryNames) shiftNamesForImport(nameImport.names, drops)
  findings.push(...leftBehind([...parts.keys()], text))
  const core = text('docProps/core.xml'), when = core ? element(core, 'modified')?.body.trim() : undefined
  findings.push(...settle(sheets, carryNames ? nameImport.names : {}, live, { epoch1904, saved: when && Number.isFinite(Date.parse(when)) ? new Date(when).toISOString() : undefined }))
  // Charts last: they may draw from any sheet. A dataset has no cells for a chart to sit
  // on, so its charts get a spreadsheet of their own beside it.
  for (const f of found.reverse()) {
    let host = sheets.find((s): s is CanvasSheet => s.id === f.on && s.kind === 'canvas')
    if (!host) {
      const names = new Set(sheets.map((s) => s.name.toLowerCase())), own = became.has(f.name.toLowerCase())
      let name = own ? t('{sheet} charts', { sheet: f.name }) : f.name
      for (let i = 2; names.has(name.toLowerCase()); i++) name = `${f.name} ${i}`
      host = { id: `${prefix}-c${++n}`, name, kind: 'canvas', cells: {} }
      sheets.splice(f.at, 0, host)
      if (own) findings.push({ code: 'chart-changed', sheet: f.name, message: t('“{sheet}” is a dataset here, which has no cells for a chart to sit on. Its charts are on “{name}”.', { sheet: f.name, name }) })
    }
    for (const c of placeCharts(host, f.charts, (n) => { const id = became.get(n.toLowerCase()); return id ? { id, up: [...drops].find(([k]) => k.toLowerCase() === n.toLowerCase())?.[1] ?? 0, hid: hid.get(n.toLowerCase()), sheet: sheets.find((s) => s.id === id) } : undefined })) {
      findings.push(c.gone
        ? { code: 'chart-dropped', sheet: f.name, message: t('The chart “{title}” on “{sheet}” was not imported: {why}.', { title: c.title, sheet: f.name, why: c.lost.join('; ') }) }
        : { code: 'chart-changed', sheet: f.name, message: t('The chart “{title}” on “{sheet}” is not quite as it was: {why}.', { title: c.title, sheet: f.name, why: c.lost.join('; ') }) })
    }
  }

  if (!sheets.length && !findings.some((f) => f.code === 'sheet-skipped')) {
    throw new ZipError('this workbook contains no worksheets')
  }

  const title = core ? element(core, 'title')?.body : undefined, author = unescapeXml((core ? element(core, 'creator')?.body : undefined) ?? '').replace(/[\u0000-\u001f\s]+/g, ' ').trim().slice(0, 200)
  return {
    sheets,
    findings: condense(findings),
    all: findings,
    title: title ? unescapeXml(title) : undefined,
    ...(author && !NOBODY.test(author) ? { author } : {}),
    ...(carryNames && Object.keys(nameImport.names).length ? { names: nameImport.names } : {}),
  }
}

/** what stands where the author should: a program, or what Windows and Office call somebody who gave no name */
const NOBODY = /^(?:bento\/dash|openpyxl|xlsxwriter|apache poi|libreoffice|microsoft(?: office)?(?: user)?|windows user|office user|user|unknown|author|admin(?:istrator)?)$/i

/** The author of an Excel file, for the workbook it is brought into: taken over where that has nothing of its own yet and no author; said, either way. */
export function importedAuthor(doc: DashDoc, author: string | undefined): { patches: Patch[]; findings: XlsxFinding[] } {
  const own = typeof doc.meta?.author === 'string' ? doc.meta.author.trim() : ''
  if (!author || own === author) return { patches: [], findings: [] }
  const empty = !own && doc.sheets.every((s) => s.kind === 'canvas' && !Object.keys((s as CanvasSheet).cells ?? {}).length)
  return empty
    ? { patches: [{ op: 'setDocProps', props: { meta: { ...doc.meta, author } } } as Patch], findings: [{ code: 'author', message: t('“{name}” is the author of this workbook now, as in the Excel file. About this workbook changes that.', { name: author }) }] }
    : { patches: [], findings: [{ code: 'author', message: t('The author of the Excel file, “{name}”, was not taken over, because this workbook has an author or sheets of its own.', { name: author }) }] }
}

/** How many of one KIND of finding, on one sheet, are worth listing before the
 *  rest become a count. */
const FINDING_RUN = 3
const CHART_RUN = 12
const CHART_CODES = new Set<XlsxFinding['code']>(['chart-changed', 'chart-dropped'])

/**
 * Collapse repetition, without dropping the fact that it happened.
 *
 * A real financial model — measured on a 4-sheet cost model with 34 columns of
 * mixed-type data — produces over EIGHTY findings, one per column, and the
 * banner that was supposed to say "here is what opening this file decided on
 * your behalf" becomes a wall nobody reads. That is a worse outcome than a
 * shorter list: an unread warning and an absent warning are the same warning.
 *
 * So the first few of each (code, sheet) pair are listed in full and the rest
 * become one line with the count. Nothing is hidden — the number is there, and
 * the columns are still flagged on the columns themselves via `failed`.
 */
function condense(findings: XlsxFinding[]): XlsxFinding[] {
  const seen = new Map<string, number>()
  const out: XlsxFinding[] = []
  const extra = new Map<string, { n: number; f: XlsxFinding }>()
  for (const f of findings) {
    if (f.code === 'part-dropped') { out.push(f); continue } // (each is another thing)
    const key = `${f.code}${f.sheet ?? ''}`
    const n = (seen.get(key) ?? 0) + 1
    seen.set(key, n)
    // (each chart has its own reason, and they are not columns)
    if (n <= (CHART_CODES.has(f.code) ? CHART_RUN : FINDING_RUN)) out.push(f)
    else if (CHART_CODES.has(f.code)) { const e = extra.get('charts'); extra.set('charts', { n: (e?.n ?? 0) + 1, f }) }
    else extra.set(key, { n: n - FINDING_RUN, f })
  }
  for (const [k, { n, f }] of extra) {
    if (k === 'charts') { out.push({ code: f.code, message: t('…and {n} more charts that are not as they were.', { n }) }); continue }
    out.push({
      code: f.code, sheet: f.sheet,
      message: f.sheet && f.column === undefined
        ? t('…and {n} more in “{sheet}” with the same note.', { n, sheet: f.sheet })
        : f.sheet
        ? (n === 1
          ? t('…and 1 more column in “{sheet}” with the same note.', { sheet: f.sheet })
          : t('…and {n} more columns in “{sheet}” with the same note.', { n, sheet: f.sheet }))
        : (n === 1
          ? t('…and 1 more column with the same note.')
          : t('…and {n} more columns with the same note.', { n })),
    })
  }
  return out
}

/** What one sheet needs from the workbook around it, and what it reports back
 *  to it. Bundled rather than added to an already long parameter list. */
interface SheetCtx {
  /** the sheet is protected: what may be changed all the same is marked */
  shut?: boolean
  /** names a formula on this sheet may mention and still go live */
  liveNames: ReadonlySet<string>
  /** filled in: sheet name → rows Excel had that dash does not */
  drops: Map<string, number>
  /** the `xl/tables/*.xml` parts this worksheet relates to */
  tables: string[]
  /** what its formulas may point at */
  reach: Reach
  /** filled in: the cells whose formulas went live */
  live: LiveCell[]
  /** the worksheet already read by `readSheetCells`, so it is scanned once */
  parsed?: ReturnType<typeof readSheetCells>
}

function readOneSheet(
  xml: string, name: string, id: string, shared: string[], styles: Styles,
  epoch1904: boolean, findings: XlsxFinding[], opts: XlsxImportOpts,
  ctx: SheetCtx,
): TableSheet {
  const { cells, merges, maxCol, widths, validations, pane } = ctx.parsed ?? readSheetCells(xml, shared)
  const table = ctx.tables.length ? readTable(ctx.tables[0]) : null
  if (ctx.tables.length > 1) {
    findings.push({
      code: 'totals-row', sheet: name,
      message: t('“{sheet}” holds {n} Excel tables. A dash sheet holds one, so the first became this sheet and the others came in as ordinary rows beside it, totals rows included.', { sheet: name, n: ctx.tables.length }),
    })
  }

  if (merges.length) {
    findings.push({
      code: 'merged-cells', sheet: name,
      message: merges.length === 1
        ? t('“{sheet}” has a merged range ({list}). Its value stays in the top-left cell only, so a heading isn’t repeated across every cell it spanned.', { sheet: name, list: merges[0] })
        : t('“{sheet}” has {n} merged ranges ({list}). Each keeps its value in its top-left cell only, so a heading isn’t repeated across every cell it spanned.', {
          sheet: name, n: merges.length, list: `${merges.slice(0, 3).join(', ')}${merges.length > 3 ? ', …' : ''}`,
        }),
    })
  }

  // The used range. Rows are taken from the first row that has anything in it:
  // a report with four blank rows of letterhead above the table is common, and
  // importing them as empty rows makes every column read as ambiguous.
  const rowsUsed = [...new Set(cells.map((c) => c.row))].sort((a, b) => a - b)
  const firstRow = rowsUsed.length ? rowsUsed[0] : 0
  const lastRow = rowsUsed.length ? rowsUsed[rowsUsed.length - 1] : -1
  const width = maxCol + 1

  // COLUMNS KEEP THEIR POSITION, always from column A. A table starting at C2
  // could have its two empty leading columns trimmed — and then every A1
  // formula in the sheet would point two columns off. Position is what a
  // formula means; an empty column is cosmetic. So the empties stay, and are
  // reported so nobody thinks dash invented them.
  const grid: Array<Array<RawCell | undefined>> = []
  for (const c of cells) {
    const r = c.row - firstRow
    ;(grid[r] ??= [])[c.col] = c
  }

  // THE HEADER IS NOT ALWAYS ROW 1 — see `titleRowAbove`. An explicit
  // instruction always wins; otherwise a spanning title over a full header row
  // moves the header down one, and says so.
  const told = opts.header !== undefined || opts.headerRow !== undefined
  const title = told ? null : titleRowAbove(grid, merges, firstRow, styles)
  // A table SAYS where its header is (`headerRowCount`), which beats inferring
  // it — but only for the rows the table actually covers.
  const tableHead = table && !told && !title && table.box.top === firstRow
    ? table.headerRows : null
  const head = opts.headerRow !== undefined
    ? { start: Math.max(0, Math.floor(opts.headerRow)) + 1, sure: true }
    : title
      ? { start: 2, sure: true }
      : tableHead !== null
        ? { start: tableHead, sure: true }
        : decideHeader(grid[0] ?? [], grid, styles, opts.header)
  const bodyStart = head.start
  const headerRow = bodyStart > 0 ? (grid[bodyStart - 1] ?? []) : []
  if (title) {
    const at = firstRow + 2
    findings.push({
      code: 'header-row', sheet: name,
      message: t('Row {row} of “{sheet}” is a title spanning {range}, so the column names were taken from row {header} instead. The title (“{title}”) is not in the data. If that’s wrong, import again and say the header is row {row}.', {
        row: firstRow + 1, sheet: name, range: title.merge, header: at, title: title.text,
      }),
    })
  }
  if (bodyStart === 0 && opts.header === undefined) {
    findings.push({
      code: 'no-header', sheet: name,
      message: t('“{sheet}” doesn’t seem to start with a header row, so its columns are named by position. Rename them, or import again and say there is a header.', { sheet: name }),
    })
  } else if (!head.sure && !told) {
    // The undecidable case, and it costs a ROW OF DATA if we are wrong. Every
    // column of an all-text sheet looks exactly like its own heading, so there
    // is no evidence in the file and the honest thing is to say which way it
    // was resolved rather than to resolve it quietly.
    findings.push({
      code: 'no-header', sheet: name,
      message: t('Every column in “{sheet}” is text, so its first row could be a header or data. It was taken as the header — if it was data, import again without a header.', { sheet: name }),
    })
  }

  let leadingBlank = 0
  while (leadingBlank < width && !cells.some((c) => c.col === leadingBlank)) leadingBlank++
  if (leadingBlank > 0 && leadingBlank < width) {
    findings.push({
      code: 'leading-blanks', sheet: name,
      message: leadingBlank === 1
        ? t('“{sheet}” starts at column {col}. The empty column before it was kept, so its formulas still point at the right cells.', { sheet: name, col: colToLetters(leadingBlank) })
        : t('“{sheet}” starts at column {col}. The {n} empty columns before it were kept, so its formulas still point at the right cells.', { sheet: name, col: colToLetters(leadingBlank), n: leadingBlank }),
    })
  }

  // THE TOTALS ROW LEAVES THE DATA. Only when the table's last row IS the
  // sheet's last row: anything below it is somebody else's rows, and trimming
  // then would delete them.
  const totalsRows = table && table.totalsRows > 0 && table.box.bottom === lastRow
    ? Math.min(table.totalsRows, Math.max(0, lastRow - firstRow + 1 - bodyStart))
    : 0

  const dataRows = grid.slice(bodyStart)
  const rowCount = Math.max(0, lastRow - firstRow + 1 - bodyStart - totalsRows)

  // What Excel's row numbering has and dash's does not: the blank letterhead
  // above the table, plus the header. Every reference written against this
  // sheet — in a formula (below) or in a defined name (importXlsx) — moves by
  // exactly this much.
  ctx.drops.set(name, firstRow + bodyStart)

  // Data validation, mapped to COLUMNS before the loop that builds them —
  // `lastRow - firstRow` is the body's extent, which is what decides whether a
  // rule covered the whole column or a slice of it.
  const dvByCol = validationsByColumn(validations, epoch1904, name, lastRow - firstRow + 1, findings)
  const offers = new Set(validations.filter((v) => v.free && !v.hideDropdown && v.type === 'list').flatMap((v) => v.sqref.trim().split(/\s+/).flatMap((r) => { const b = refBox(r.replace(/\$/g, '')); return b ? Array.from({ length: Math.min(b.right - b.left + 1, 16384) }, (_, i) => b.left + i) : [] })))

  const columns: Column[] = []
  const data: Record<string, ColumnData> = {}
  const overrides: Record<string, CellOverride> = {}
  const ids = new Set<string>()
  const sheetRef = {} as TableSheet
  let leapSeen = false
  let timeSeen = false
  let notLive = 0
  let liveCount = 0
  let arrays = false
  const missingFns = new Set<string>()
  const inexactFns = new Set<string>()
  const missingNames = new Set<string>()
  let formatted = 0
  let formatSkipped = 0

  for (let ci = 0; ci < width; ci++) {
    const rawName = bodyStart > 0 ? cellText(headerRow[ci], shared, styles, epoch1904) : ''
    let colId = columnId(rawName, ci)
    if (ids.has(colId)) {
      let k = 2
      while (ids.has(`${colId}-${k}`)) k++
      findings.push({
        code: 'duplicate-header', sheet: name, column: rawName,
        message: t('“{sheet}” has two columns called “{column}”; the second is kept as a separate column.', { sheet: name, column: rawName }),
      })
      colId = `${colId}-${k}`
    }
    ids.add(colId)
    if (bodyStart > 0 && blank(rawName)) {
      findings.push({
        code: 'empty-header', sheet: name, column: colId,
        message: t('Column {col} of “{sheet}” has no name in the header row.', { col: colToLetters(ci), sheet: name }),
      })
    }

    const column = Array.from({ length: rowCount }, (_, r) => dataRows[r]?.[ci])
    const plan = planColumn(column, styles)
    if (plan.ambiguous) {
      findings.push({
        code: 'mixed-types', sheet: name, column: rawName || colId,
        message: t('“{column}” holds more than one kind of value, so it came in as text and nothing was lost. Set its type once you’ve decided what it is.', { column: rawName || colId }),
      })
    }

    const values: unknown[] = []
    let lostHere = 0
    for (let r = 0; r < rowCount; r++) {
      const cell = column[r]
      const key = `${colId}:${r + 1}`
      const out = coerceCell(cell, plan, styles, epoch1904)
      if (out.lost) lostHere++
      if (out.leap1900) leapSeen = true
      // A TIME OF DAY, not "any string with a T in it" — which is what this
      // was, and `Financials` set the flag on a sheet with no dates at all.
      if (plan.type === 'date' && typeof out.v === 'string' && out.v.includes('T')) timeSeen = true
      // (nor does it go blank: import.ts `coerceKept`. What is no number, day or yes here comes in as a column of text would have it)
      values.push(out.lost ? asWritten(coerceCell(cell, { ...plan, type: 'text' }, styles, epoch1904).v, plan) : out.v)

      // APPEARANCE. Written through the same overlay as a hand correction and
      // deliberately WITHOUT a value: every reader of the overlay asks
      // `'v' in over` (grid.ts, preview.ts, steps.ts, the export below), so a
      // bolded cell cannot move a total, a chart, a pivot or an export by one
      // digit. cellfmt.ts's one line, honoured from the import side.
      const look = cell ? styles.look[cell.s] : undefined
      if (look) {
        if (formatted < CELL_FORMAT_BUDGET) {
          overrides[key] = { ...(overrides[key] ?? {}), ...look }
          formatted++
        } else formatSkipped++
      }

      if (cell?.f !== undefined) {
        // LIVENESS IS DECIDED ON THE ORIGINAL TEXT, BEFORE ANY SHIFT, and the
        // order is not cosmetic. Shifting first ran `Sheet2!A1*3` through
        // a1.ts, which leaves `Sheet2` alone and then dutifully moves the `A1`
        // after it — off the top of the sheet, into `Sheet2!#REF!*3`. So the
        // very formula we were refusing to trust got corrupted on its way into
        // the field that exists to preserve it verbatim.
        const live = formulaGate(cell, ctx, false)
        if (live.ok) {
          // Row references shift by exactly the rows we did not import: the
          // blank rows above the table plus the header.
          // `shiftRefsForInsert(..., 0, -k)` is the same call the grid makes
          // when someone deletes k rows at the top, which is precisely what
          // happened to this formula's world.
          const drop = firstRow + bodyStart
          const moved = drop > 0 ? shiftRefsForInsert(cell.f, 'row', 0, -drop) : cell.f
          overrides[key] = { ...(overrides[key] ?? {}), f: `=${moved}` }
          ctx.live.push({ sheet: sheetRef, key, row: r, col: ci, src: cell.said ?? cell.f, had: storedOf(cell), shown: out.v, ...(cell.array ? { array: cell.array, size: { rows: 1, cols: 1 } } : {}) })
          liveCount++
        } else {
          // The value stays (it is in `values` already); the source is kept
          // beside it, EXACTLY as the workbook wrote it, so nothing the author
          // wrote is lost and a re-export puts it back where it came from.
          overrides[key] = {
            ...(overrides[key] ?? {}), xlsxF: `=${cell.said ?? cell.f}`,
            ...(cell.array ? { xlsxArray: cell.array } : {}),
          }
          notLive++
          if ('array' in live && live.array) arrays = true
          if ('fn' in live && live.fn) missingFns.add(live.fn)
          if ('name' in live && live.name) missingNames.add(live.name)
          if ('inexact' in live && live.inexact) inexactFns.add(live.inexact)
        }
      }
    }

    if (lostHere) {
      findings.push({
        code: 'coerce-failed', sheet: name, column: rawName || colId,
        message: keptAsText(rawName || colId, plan.type, lostHere),
      })
    }

    // Times of day are text here, and times again in Excel: the format says which they are.
    const timed = plan.type === 'text' && !plan.format && column.some((c) => c && kindOf(c, styles) === 'time') && column.every((c) => !c || ['time', 'blank'].includes(kindOf(c, styles)))
    columns.push({
      id: colId,
      name: bodyStart > 0 && !blank(rawName) ? rawName.trim() : `Column ${ci + 1}`,
      type: offers.has(ci) && plan.type === 'text' ? 'enum' : plan.type,
      ...(offers.has(ci) && (plan.type === 'text' || plan.type === 'enum') && dvByCol.get(ci)?.list ? { options: dvByCol.get(ci)!.list } : {}),
      ...(plan.format ? { format: plan.format } : timed ? { format: 'hh:mm:ss' } : {}),
      ...failedIn(plan.type, lostHere),
      ...(widths.has(ci) ? { w: widths.get(ci) } : {}),
      // (a list that only offers is a category here, and that is how one goes out)
      ...(dvByCol.has(ci) && !(offers.has(ci) && (plan.type === 'text' || plan.type === 'enum')) ? { validate: dvByCol.get(ci) } : {}),
    })
    data[colId] = { enc: 'raw', v: values as Array<number | string | boolean | null> }
  }

  if (leapSeen) {
    findings.push({
      code: 'date-1900-bug', sheet: name,
      message: t('“{sheet}” contains 29 February 1900, a date Excel shows but that never existed. It was kept as written rather than moved a day.', { sheet: name }),
    })
  }
  if (timeSeen) {
    findings.push({
      code: 'time-of-day', sheet: name,
      message: t('Some dates in “{sheet}” include a time of day; the time was kept.', { sheet: name }),
    })
  }
  if (formatSkipped) {
    findings.push({
      code: 'cell-format', sheet: name,
      message: t('{n} formatted cells in “{sheet}” kept their bold, colour, background and borders; {skipped} more did not, because styling every cell of a long sheet would make the file much larger. All the values are there.', { n: formatted, sheet: name, skipped: formatSkipped }),
    })
  }
  if (notLive) {
    const fns = [...missingFns].slice(0, 4).join(', ')
    const nms = [...missingNames].slice(0, 4).join(', ')
    const inexact = [...inexactFns].slice(0, 4).join(', ')
    const why = fns ? t('dash doesn’t have {fns} yet', { fns })
      : inexact ? t('dash doesn’t yet compute {fns} exactly as Excel does', { fns: inexact })
      : nms ? t('dash couldn’t follow {names}', { names: nms })
        : arrays ? t('Excel array formulas')
          : t('references to other sheets or outside data')
    findings.push({
      code: 'formula-not-live', sheet: name,
      message: notLive === 1
        ? t('1 formula in “{sheet}” couldn’t be made live ({why}). It shows the value Excel last calculated, and its formula text is kept.', { sheet: name, why })
        : t('{n} formulas in “{sheet}” couldn’t be made live ({why}). They show the values Excel last calculated, and their formula text is kept.', { n: notLive, sheet: name, why }),
    })
  }

  // THE TOTALS ROW, as the column property it is in Excel's own schema.
  const totals: NonNullable<TableSheet['totals']> = {}
  const lostTotals: string[] = []
  if (table && totalsRows) {
    for (const [ci, fn] of table.totals) {
      const col = columns[ci]
      if (!col) continue
      const dashFn = TOTALS_FN[fn]
      if (dashFn) totals[col.id] = dashFn
      // `custom`, `stdDev` and `var` have no dash total. Inventing the nearest
      // one would print a number under a column that is not the number the
      // author asked for, which is worse than an empty footer.
      else lostTotals.push(`${col.name} (${fn})`)
    }
    const kept = Object.keys(totals).length
    const label = [...table.labels.values()][0]
    // One sentence per fact, in the reader's terms: what became of the row,
    // then anything that did not survive the trip.
    const parts = [
      kept === 0
        ? t('The totals row of {table} was taken out of the data, so it won’t sort or filter with it.', { table: table.name })
        : kept === 1
          ? t('The totals row of {table} became a column total, so it won’t sort or filter with the data.', { table: table.name })
          : t('The totals row of {table} became {n} column totals, so it won’t sort or filter with the data.', { table: table.name, n: kept }),
    ]
    if (label) parts.push(t('Its “{label}” label isn’t carried — dash labels its own totals row.', { label }))
    if (lostTotals.length) {
      parts.push(lostTotals.length === 1
        ? t('There is no equivalent here for {list}, so that total was left off.', { list: lostTotals[0] })
        : t('There is no equivalent here for {list}, so those totals were left off.', { list: lostTotals.join(', ') }))
    }
    findings.push({
      code: 'totals-row', sheet: name,
      message: parts.join(' '),
    })
  }

  // CONDITIONAL FORMATTING (condfmtxlsx.ts), onto the columns just built.
  const firstData = firstRow + bodyStart
  const cfIn = rowCount
    ? readCondFmt(xml, styles.dxfs ?? [], columns, firstData, firstData + rowCount - 1,
      (n) => serialToIso(n, epoch1904, n % 1 !== 0))
    : null
  if (cfIn && cfIn.skipped) {
    findings.push({
      code: 'conditional-format', sheet: name,
      message: t('Conditional formatting rules not imported from “{sheet}”: {n} ({why}). The cells keep their values.', {
        n: cfIn.skipped, sheet: name, why: cfIn.reasons.join(', '),
      }),
    })
  }
  if (cfIn && cfIn.widened) {
    findings.push({
      code: 'conditional-format', sheet: name,
      message: t('Conditional formatting rules from “{sheet}” widened from part of a column to all of it, because in dash a rule belongs to the column: {n}.', {
        n: cfIn.widened, sheet: name,
      }),
    })
  }
  const condfmt = cfIn && Object.keys(cfIn.condfmt).length ? cfIn.condfmt : null

  // FROZEN PANES. Excel's `ySplit` counts SHEET rows and its first one is the
  // header; a dash dataset pins its header on its own, and `frozen.rows`
  // counts DATA rows. So the `ySplit="1"` every fixture carried maps to zero
  // frozen rows and loses NOTHING — the reader still sees the header — while
  // `ySplit="2"` over a one-row header is the one data row the author pinned.
  // Clamped to leave a row and a column free, which is `freezeAt`'s rule and
  // is what stops a grid that cannot scroll.
  const dropRows = firstRow + bodyStart
  const frozen = {
    rows: Math.max(0, Math.min(pane.rows - dropRows, Math.max(0, rowCount - 1))),
    cols: Math.max(0, Math.min(pane.cols, Math.max(0, columns.length - 1))),
  }

  // The table IS the sheet: then `Sales[Amount]` can mean its column.
  const whole = table && ctx.tables.length === 1 && table.box.left === 0 && table.box.right >= width - 1 && table.headerRows === 1
    && table.box.top + 1 === firstRow + bodyStart && table.box.bottom - table.totalsRows === firstRow + bodyStart + rowCount - 1
  return Object.assign(sheetRef, {
    id, name, kind: 'table',
    ...(whole ? { tableName: table.name } : {}),
    rids: rowCount ? [[1, rowCount]] : [],
    columns,
    data,
    ...(Object.keys(totals).length ? { totals } : {}),
    ...(frozen.rows || frozen.cols ? { frozen } : {}),
    ...(condfmt ? { condfmt } : {}),
    ...(Object.keys(overrides).length ? { cells: overrides } : {}),
    steps: [{
      op: 'import',
      from: opts.source ?? `${name}.xlsx`,
      at: opts.at ?? '',
      rows: rowCount,
      note: liveCount ? `${liveCount} cell formula(s) imported live` : undefined,
    }],
  } as TableSheet)
}

// --- a worksheet as a SPREADSHEET ----------------------------------------------
//
// docs/dash-sheet-kinds.md: ".xlsx import currently lands as a dataset and
// guesses types. It should land as a spreadsheet — that is what an xlsx IS."
// An Excel model is a LAYOUT: a title in A1, inputs in B3:B7, a SUM in B9 that
// points at them. Read as a dataset it loses all three — the title becomes a
// header, the inputs a column, the SUM a row of data, and every formula is
// shifted into coordinates that only exist because the header was taken out.
// So a worksheet that is not one clean table lands as `kind: 'canvas'` with
// every cell where Excel had it, and NOTHING SHIFTS: B9 is B9, which is why the
// formulas here never go through `shiftRefsForInsert` the way the dataset ones
// do.

/**
 * Cheap evidence, before paying for a trial dataset read: is this worksheet
 * even SHAPED like a table? A formula, a merged cell or a mostly-empty used
 * range all say "a model", and the trial would only rediscover it — while
 * allocating a full column array per column for a sheet that might have one
 * cell in A1 and one in XFD1048576.
 */
function looksTabular(p: ReturnType<typeof readSheetCells>): boolean {
  if (!p.cells.length || p.merges.length) return false
  let top = Infinity
  let bottom = -1
  for (const c of p.cells) {
    if (c.f !== undefined) return false
    if (c.row < top) top = c.row
    if (c.row > bottom) bottom = c.row
  }
  const area = (bottom - top + 1) * (p.maxCol + 1)
  // A table is mostly full. Half-empty is a layout with gaps in it.
  return p.cells.length * 2 >= area
}

/** The dataset findings that mean "this was not one clean table". Any of
 *  them, and the worksheet lands as a spreadsheet instead. */
const NOT_A_TABLE = new Set<XlsxFinding['code']>([
  'mixed-types', 'coerce-failed', 'header-row', 'no-header', 'empty-header',
  'duplicate-header', 'leading-blanks', 'merged-cells', 'formula-not-live',
])

/**
 * THE RULE (docs/DECISIONS.md, 2026-12-21). A worksheet is a dataset when the
 * dataset reading of it is LOSSLESS AND UNREMARKABLE: a header row, at least
 * one row under it, every column one type, no formulas, no merges, and no
 * finding that apologises for the reading. Anything else is a spreadsheet,
 * because a spreadsheet loses nothing — it is the safe default, and the
 * dataset is the earned one.
 */
function cleanTable(sheet: TableSheet, trial: readonly XlsxFinding[]): boolean {
  if (!sheet.rids.length || !sheet.columns.length) return false
  return !trial.some((f) => NOT_A_TABLE.has(f.code))
}

/** A date/time code dash's own formatter reads the same way Excel does:
 *  letters, separators and AM/PM only, with the locale tag `[$-409]` gone. */
function simpleTemporal(code: string): string | undefined {
  if (code === SYSTEM_DATE || code === SYSTEM_DATE_TIME) return code
  // (`;@` only says that a text is shown as it is. Words between the parts stay: `yyyy"年"m"月"d"日"`)
  code = code.replace(/;@$/, '')
  const worded = code.replace(/\[\$-[0-9A-Fa-f]+\]/g, ''), bare = worded.replace(/"[^"]*"|\\./g, '')
  if (worded.includes('"') && worded.length <= 255 && /^(?:[ymdhs]|AM\/PM|A\/P|[/:.\-, ])+$/i.test(bare) && isTemporalPattern(worded)) return worded
  const c = code.replace(/\[\$-[0-9A-Fa-f]+\]/g, '').replace(/\\(.)/g, '$1').trim()
  return /^(?:[ymdhs]|AM\/PM|[/:.\-, ])+$/i.test(c) && isTemporalPattern(c) ? c : undefined
}

/**
 * An Excel number format in dash's pattern vocabulary (cellprops.ts's
 * presets: `$#,##0.00`, `0.0%`, `#,##0`), or undefined for General.
 *
 * Excel's codes are a language — four sections, colours, conditions, padding
 * (`_)`), fill (`* `), locale-tagged currency (`[$€-407]`) — and dash's
 * formatter reads one section of prefix, digits and suffix. Passing the raw
 * code through would print the padding as text (`_("$"* 1,200.00_)`), so the
 * FIRST section is read for what it means (symbol, grouping, decimals,
 * percent) and re-spelled. Scientific notation has no dash spelling and stays
 * General rather than becoming a fixed-point number that hides its exponent.
 */
/**
 * TWO SPELLINGS OF ONE LOOK, and neither is guessed from its letters: `0 h` is a number of hours, `h` a clock, and Excel writes
 * the first `0" h"`. dash's short spelling is used where it SHOWS the same as Excel's code, over `SAMPLES`; the whole code else.
 */
const SAMPLES = [0, 1, -5, 0.005, 0.25, -0.5, 12.345, 45, 1234.5, -1234.567, 1234567.891]
const looks = (f: string, v: number, excel: boolean): string => { const x = shownCode(v, f), s = x || excel ? x?.text ?? '' : formatValue(v, { type: 'number', format: f }); return `${s.replace(/[\u00a0\u202f]/g, ' ').trim()} ${x?.color ?? ''}` }
/** does dash's `short` show what Excel shows by `code`? */
const alike = (short: string, code: string): boolean => SAMPLES.every((v) => looks(short, v, false) === looks(code, v, true))
const patterns = new Map<string, string | undefined>()
function numberPattern(code: string): string | undefined {
  if (patterns.has(code)) return patterns.get(code)
  const short = shortPattern(code), is = isNumberCode(code) && !/^General$/i.test(code) && (!short || !alike(short, code)) ? code : short
  if (patterns.size > 4_000) patterns.clear()
  patterns.set(code, is)
  return is
}
/** hours past a day: a time of day cannot say it */
const ELAPSED = /^(?:\[[$][^\]]*\])?\[(?:h+|m+|s+)\]/i
function shortPattern(code: string): string | undefined {
  if (!code || code === 'General') return undefined
  let prefix = ''
  let suffix = ''
  let body = ''
  let pct = false
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]
    let lit = ''
    if (ch === ';') break
    if (ch === '"') {
      const j = code.indexOf('"', i + 1)
      lit = code.slice(i + 1, j < 0 ? code.length : j)
      i = j < 0 ? code.length : j
    } else if (ch === '\\') { lit = code[i + 1] ?? ''; i++ }
    else if (ch === '_' || ch === '*') { i++; continue }
    else if (ch === '[') {
      const j = code.indexOf(']', i)
      const inner = code.slice(i + 1, j < 0 ? code.length : j)
      i = j < 0 ? code.length : j
      if (inner.startsWith('$')) lit = inner.slice(1).split('-')[0]
      else continue
    } else if (/[#0?,.]/.test(ch)) { body += ch; continue }
    else if (ch === '%') { pct = true; continue }
    else if ((ch === 'E' || ch === 'e') && /[+-]/.test(code[i + 1] ?? '')) return undefined
    else lit = ch
    if (/[0-9#%]/.test(lit)) return undefined
    if (body) suffix += lit
    else prefix += lit
  }
  if (!/[#0?]/.test(body)) return undefined
  const dot = body.indexOf('.')
  const group = (dot < 0 ? body : body.slice(0, dot)).includes(',')
  const dp = dot < 0 ? 0 : (body.slice(dot + 1).match(/[#0?]/g) ?? []).length
  return `${prefix.trim()}${group ? '#,##0' : '0'}${dp ? `.${'0'.repeat(Math.min(dp, 9))}` : ''}${pct ? '%' : ''}${suffix.trimEnd()}`
}

/** The dash pattern for an Excel code, whatever value it sits on. */
function patternOf(code: string): string | undefined {
  const k = classifyFormat(code)
  if (k === 'text') return '@'
  if (k === 'date') return simpleTemporal(code) ?? (formatHasTime(code) ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd')
  if (k === 'time') return ELAPSED.test(code) ? code : simpleTemporal(code) ?? (shownCode(0.75, code) ? code : 'hh:mm')
  return numberPattern(code)
}

/**
 * One cell's VALUE and FORMAT as a spreadsheet holds them: numbers stay
 * numbers (percent NOT multiplied — the second silent disaster), and a date
 * or time becomes its canonical TEXT with a date pattern stamped, which is how
 * a spreadsheet cell holds a date (cellprops.ts rule 8; datetime.ts says why
 * the file never holds a serial).
 */
function gridValue(
  c: RawCell, styles: Styles, epoch1904: boolean,
): { v?: unknown; format?: string; leap1900?: boolean } {
  const k = kindOf(c, styles)
  const code = styles.xf[c.s] ?? ''
  const n = c.v === '' ? NaN : Number(c.v)
  switch (k) {
    case 'blank': return {}
    case 'error': return { v: c.text ?? c.v }
    case 'bool': return { v: c.v === '1' || c.v.toLowerCase() === 'true' }
    case 'text':
      return { v: c.text ?? c.v, ...(classifyFormat(code) === 'text' ? { format: '@' } : {}) }
    case 'date': {
      if (c.t === 'd') {
        const iso = (c.text ?? c.v).slice(0, 10)
        return { v: iso, format: 'yyyy-mm-dd' }
      }
      if (!Number.isFinite(n)) return { v: c.v }
      const timed = formatHasTime(code)
      const iso = serialToIso(n, epoch1904, timed)
      if (iso === null) return { v: n }
      const leap1900 = !epoch1904 && Math.floor(n) === 60
      if (!timed) return { v: iso, format: simpleTemporal(code) ?? 'yyyy-mm-dd', leap1900 }
      const dt = iso.replace('T', ' ')
      const short = dt.endsWith(':00') ? dt.slice(0, 16) : dt
      return {
        v: short,
        format: simpleTemporal(code) ?? (short.length > 16 ? 'yyyy-mm-dd hh:mm:ss' : 'yyyy-mm-dd hh:mm'),
        leap1900,
      }
    }
    case 'time': {
      // A DURATION past a day (`[h]:mm` over 1.5) is not a time of day, and
      // dash's time text cannot spell 36:00 — it stays the number it is.
      if (!Number.isFinite(n) || n < 0 || n >= 1) return { v: Number.isFinite(n) ? n : c.v, ...(Number.isFinite(n) && shownCode(n, code) ? { format: code } : {}) }
      // (text says whole seconds: tenths, and what a sum of hours would lose, stay a number)
      if ((ELAPSED.test(code) || /s\.0/i.test(code)) && Math.abs(n * 86_400 - Math.round(n * 86_400)) > 1e-3 && shownCode(n, code)) return { v: n, format: code }
      const full = clock(n)
      const short = full.endsWith(':00') ? full.slice(0, 5) : full
      return { v: short, format: ELAPSED.test(code) ? code : simpleTemporal(code) ?? (shownCode(short, code) ? code : short.length > 5 ? 'hh:mm:ss' : 'hh:mm') }
    }
    default: {
      if (!Number.isFinite(n)) return { v: c.v }
      const format = numberPattern(code)
      return { v: n, ...(format ? { format } : {}) }
    }
  }
}

/**
 * One worksheet as a spreadsheet (`CanvasSheet`). Cells keep their Excel
 * address (`B9`), formulas go live where `liveFormula` says dash computes the
 * same answer and keep Excel's cached value plus `xlsxF` where it does not —
 * the dataset path's rule, unchanged, because the gate is about the FORMULA,
 * not about the kind of sheet it sits on.
 */
function readGridSheet(
  p: ReturnType<typeof readSheetCells>, name: string, id: string, styles: Styles,
  epoch1904: boolean, findings: XlsxFinding[], ctx: SheetCtx,
): CanvasSheet {
  const cells: Record<string, CanvasCell> = {}
  const sheet = { id, name, kind: 'canvas', cells } as CanvasSheet
  // The results an array formula left in the cells of its block are not values of theirs.
  const covered = new Map<string, LiveCell>()
  let outside = 0
  let notLive = 0
  let painted = 0
  let paintSkipped = 0
  let leap = false
  let arrays = false
  let lastRow = -1
  let lastCol = -1
  const missingFns = new Set<string>()
  const missingNames = new Set<string>()
  const inside = (row: number, col: number): boolean =>
    row >= 0 && col >= 0 && row < SHEET_MAX_ROWS && col < SHEET_MAX_COLS

  // The same appearance budget as a dataset: a workbook whose author coloured
  // every cell must not become a document that is mostly paint.
  const paint = (cell: CanvasCell, s: number): boolean => {
    const look = styles.look[s]
    const lay = styles.layout?.[s], open = ctx.shut === true && styles.open?.[s] === true
    if (!look && !lay && !open) return false
    if (painted >= CELL_FORMAT_BUDGET) { paintSkipped++; return false }
    Object.assign(cell, look ?? {}, lay ?? {}, open ? { unlocked: true } : {})
    painted++
    return true
  }

  for (const c of p.cells) {
    if (!inside(c.row, c.col)) { outside++; continue }
    const cell: CanvasCell = {}
    const val = gridValue(c, styles, epoch1904)
    if (val.leap1900) leap = true
    if (c.f !== undefined) {
      const gate = formulaGate(c, ctx, true)
      if (gate.ok) {
        cell.f = `=${c.f}`
        const box = c.array ? refBox(c.array) : null
        const one: LiveCell = { sheet, key: `${colToLetters(c.col)}${c.row + 1}`, row: c.row, col: c.col, src: c.said ?? c.f, had: storedOf(c), shown: val.v, ...(box ? { array: c.array, size: { rows: box.bottom - box.top + 1, cols: box.right - box.left + 1 } } : {}) }
        ctx.live.push(one)
        if (box && (box.right > box.left || box.bottom > box.top)) for (let r = box.top; r <= box.bottom; r++) for (let k = box.left; k <= box.right; k++) if (r !== c.row || k !== c.col) covered.set(`${colToLetters(k)}${r + 1}`, one)
      } else {
        if (val.v !== undefined) cell.v = val.v
        cell.xlsxF = `=${c.said ?? c.f}`
        // The value the source was kept AGAINST. `xlsxF` is only Excel's while
        // the cell still shows what Excel computed: an editor that overwrites
        // or clears `v` (any build, any peer — none of them know `xlsxF`)
        // leaves the two disagreeing, and the export then writes the edit,
        // not a formula that `fullCalcOnLoad` would use to undo it.
        cell.xlsxV = val.v ?? null
        if (c.array) { cell.xlsxArray = c.array; arrays = true }
        notLive++
        if ('fn' in gate && gate.fn) missingFns.add(gate.fn)
        if ('name' in gate && gate.name) missingNames.add(gate.name)
      }
      // A Text pattern on a formula would make the cell's source read as text
      // the moment somebody edits it (cellprops.ts rule 1) — so not that one.
      // A formula with NO cached value (dash's own export writes none) still
      // has its pattern on the style, and keeps it.
      const format = val.format ?? (val.v === undefined ? patternOf(styles.xf[c.s] ?? '') : undefined)
      if (format && format !== '@') cell.format = format
    } else {
      if (val.v !== undefined) cell.v = val.v
      if (val.format) cell.format = val.format
    }
    paint(cell, c.s)
    if (!Object.keys(cell).length) continue
    const by = c.f === undefined ? covered.get(`${colToLetters(c.col)}${c.row + 1}`) : undefined
    if (by) {
      ;(by.covers ??= []).push({ key: `${colToLetters(c.col)}${c.row + 1}`, row: c.row, col: c.col, had: storedOf(c), cell: { ...cell } })
      delete cell.v
      if (!Object.keys(cell).length) continue
    }
    cells[`${colToLetters(c.col)}${c.row + 1}`] = cell
    if (c.row > lastRow) lastRow = c.row
    if (c.col > lastCol) lastCol = c.col
  }
  // A bordered or filled BLANK — the boxes of a form, a shaded input cell.
  for (const st of p.styled) {
    if (!inside(st.row, st.col)) continue
    const key = `${colToLetters(st.col)}${st.row + 1}`
    if (cells[key]) continue
    const cell: CanvasCell = {}
    if (paint(cell, st.s)) {
      cells[key] = cell
      if (st.row > lastRow) lastRow = st.row
      if (st.col > lastCol) lastCol = st.col
    }
  }

  // WIDTHS AND HEIGHTS, in pixels, keyed as the grid reads them (`cols.B`,
  // `rows["7"]`). Only near the used range: a `<col min="5" max="16384">`
  // styling every column to the right edge is 16,000 entries of nothing.
  const cols: Record<string, number> = {}
  for (const [ci, px] of p.widths) {
    if (ci < 0 || ci > lastCol + 26 || ci >= SHEET_MAX_COLS) continue
    cols[colToLetters(ci)] = Math.max(32, Math.min(2000, px))
  }
  const rows: Record<string, number> = {}
  for (const [ri, px] of p.heights) {
    if (ri < 0 || ri > lastRow + 50) continue
    rows[String(ri + 1)] = px
  }
  // A row that Excel made higher by itself is higher here for the same reason (`fitted`), and that is not stored; but dash does not
  // measure a long text that is wrapped, so where Excel needed more than dash would, its height is kept.
  const merged = mergesFromXlsx(p.merges), own = fitted({ cells, rows, merges: merged } as never)
  for (const [ri, px] of p.fits) if (ri <= lastRow && px > (own.get(ri) ?? ROW_PX) + 4) rows[String(ri + 1)] = px
  // In a high row a cell that says nothing stands at the bottom in Excel, and in the middle here.
  const high = new Set(merged.filter((m) => m.r1 > m.r0).map((m) => `${colToLetters(m.c0)}${m.r0 + 1}`))
  for (const [k, cell] of Object.entries(cells)) if (cell.valign === undefined && (cell.v !== undefined || cell.f !== undefined)) {
    const r = k.replace(/^[A-Z]+/, '')
    if ((rows[r] ?? own.get(Number(r) - 1) ?? ROW_PX) > ROW_PX + 1 || high.has(k)) cell.valign = 'bottom'
  }

  // Data validation keeps its RANGE here — the canvas kind's rules are A1
  // ranges (`CanvasSheet.validations`), so nothing is widened to a column.
  const validations: Array<{ ref: string; rule: DataRule }> = []
  for (const v of p.validations) {
    if (v.type === 'none' || v.type === '') continue
    const { rule, lost } = toDataRule(v, epoch1904)
    const boxes = v.sqref.trim().split(/\s+/)
      .map((r) => refBox(r.replace(/\$/g, '')))
      .filter((b): b is NonNullable<typeof b> => !!b && b.bottom < SHEET_MAX_ROWS && b.right < SHEET_MAX_COLS)
    if (!boxes.length) continue
    if (!rule) {
      findings.push({
        code: 'data-validation', sheet: name,
        message: t('A data validation rule on {range} of “{sheet}” was not imported: {why}. The cells keep their values, but nothing checks them.', {
          range: v.sqref, sheet: name,
          why: lost ?? t('dash has no equivalent of its “{type}” test', { type: v.type }),
        }),
      })
      continue
    }
    for (const b of boxes) validations.push({ ref: boxRef(b), rule })
    if (lost) {
      findings.push({
        code: 'data-validation', sheet: name,
        message: t('A data validation rule on “{sheet}” changed on the way in: {why}.', { sheet: name, why: lost }),
      })
    }
  }

  findings.push({
    code: 'as-spreadsheet', sheet: name,
    message: t('“{sheet}” came in as a spreadsheet, with its cells, formulas and formatting where Excel had them.', { sheet: name }),
  })
  // Merges stay merged. Only one this reader cannot use (unreadable, off the
  // sheet, overlapping an earlier one) is reported, as the dataset path does.
  const merges = mergesFromXlsx(p.merges)
  const placedRefs = new Set(merges.map(mergeRef))
  const lostMerges = p.merges.filter((r) => { const m = parseMergeRef(r); return !m || !placedRefs.has(mergeRef(m)) })
  if (lostMerges.length) {
    findings.push({
      code: 'merged-cells', sheet: name,
      message: lostMerges.length === 1
        ? t('“{sheet}” has a merged range ({list}). Its value stays in the top-left cell only, so a heading isn’t repeated across every cell it spanned.', { sheet: name, list: lostMerges[0] })
        : t('“{sheet}” has {n} merged ranges ({list}). Each keeps its value in its top-left cell only, so a heading isn’t repeated across every cell it spanned.', {
          sheet: name, n: lostMerges.length, list: `${lostMerges.slice(0, 3).join(', ')}${lostMerges.length > 3 ? ', …' : ''}`,
        }),
    })
  }
  if (outside) {
    findings.push({
      code: 'sheet-too-large', sheet: name,
      message: t('{n} cells of “{sheet}” lie past Excel’s last row or column, so they were not imported.', { n: outside, sheet: name }),
    })
  }
  if (leap) {
    findings.push({
      code: 'date-1900-bug', sheet: name,
      message: t('“{sheet}” contains 29 February 1900, a date Excel shows but that never existed. It was kept as written rather than moved a day.', { sheet: name }),
    })
  }
  if (paintSkipped) {
    findings.push({
      code: 'cell-format', sheet: name,
      message: t('{n} formatted cells in “{sheet}” kept their bold, colour, background and borders; {skipped} more did not, because styling every cell of a long sheet would make the file much larger. All the values are there.', { n: painted, sheet: name, skipped: paintSkipped }),
    })
  }
  if (notLive) {
    const fns = [...missingFns].slice(0, 4).join(', ')
    const nms = [...missingNames].slice(0, 4).join(', ')
    const why = fns ? t('dash doesn’t have {fns} yet', { fns })
      : nms ? t('dash couldn’t follow {names}', { names: nms })
        : arrays ? t('Excel array formulas')
          : t('references to other sheets or outside data')
    findings.push({
      code: 'formula-not-live', sheet: name,
      message: notLive === 1
        ? t('1 formula in “{sheet}” couldn’t be made live ({why}). It shows the value Excel last calculated, and its formula text is kept.', { sheet: name, why })
        : t('{n} formulas in “{sheet}” couldn’t be made live ({why}). They show the values Excel last calculated, and their formula text is kept.', { n: notLive, sheet: name, why }),
    })
  }

  // FROZEN PANES, as sheet ROWS and COLUMNS — on a spreadsheet nothing was
  // taken out above the data, so Excel's split is the split.
  const frozen = {
    rows: Math.min(p.pane.rows, SHEET_MAX_ROWS - 1),
    cols: Math.min(p.pane.cols, SHEET_MAX_COLS - 1),
  }
  return Object.assign(sheet, {
    id, name, kind: 'canvas' as const,
    cells,
    ...(Object.keys(cols).length ? { cols } : {}),
    ...(Object.keys(rows).length ? { rows } : {}),
    ...(frozen.rows || frozen.cols ? { frozen } : {}),
    ...(validations.length ? { validations } : {}),
    ...(merges.length ? { merges: merges.map((m) => ({ ...m })) } : {}),
  })
}

/** The displayed text of a cell, for header names. */
function cellText(
  c: RawCell | undefined, _shared: string[], styles: Styles, epoch1904: boolean,
): string {
  if (!c) return ''
  if (c.text !== undefined) return c.text
  const k = kindOf(c, styles)
  if (k === 'date') return serialToIso(Number(c.v), epoch1904) ?? c.v
  return c.v
}

/**
 * A spanning TITLE above the real header — and the repair for the worst import
 * outcome in the 2026-08-18 bounce test.
 *
 * WHAT HAPPENED. `budget.xlsx` had "Jan 2026 budget" merged across A1:C1 and
 * its real header ("Category / Budget / Actual") in row 2. Row 1 was taken as
 * the header, so column A was called "Jan 2026 budget", B and C became
 * "Column 2" and "Column 3", the real header became data row 1 — and because
 * every numeric column now held one text value, EVERY COLUMN TYPED AS TEXT. A
 * three-column budget arrived with no numbers in it, and dash said so three
 * times (`merged-cells`, `empty-header`, `mixed-types`) without ever joining
 * the three into the one sentence that would have helped.
 *
 * WHY THIS DETECTS AND ACTS RATHER THAN OFFERING. The evidence below is not a
 * heuristic about what a header usually looks like; it is a PROOF that row 1
 * is not one. A row holding a single value merged across the columns cannot be
 * the header of those columns — there is one label for three of them — and the
 * row under it names every column that has data. Nothing is discarded either
 * way: taking row 1 costs a row of real data (the header becomes a row) and
 * costs every numeric column its type, while taking row 2 costs the title,
 * which is a caption and is named in the finding. So the honest thing is to do
 * it and say it, loudly, with the row number to re-import against. Doing it
 * SILENTLY is the one answer that is wrong — that is how the finding started.
 *
 * THE EVIDENCE, all four required:
 *   1. a merged range on the first used row, spanning at least two columns;
 *   2. that row holds exactly ONE value, and it is text (a title, not data);
 *   3. the row below it has a text value in every column that has data;
 *   4. there is more than one column, and there is a row below the header.
 *
 * (2) is what keeps this from stealing a header: the two-tier `Region | Q1 Q2`
 * idiom merges B1:C1 over a row that is ALSO the header, and that row has
 * three values, not one.
 */
function titleRowAbove(
  grid: Array<Array<RawCell | undefined>>, merges: readonly string[],
  firstRow: number, styles: Styles,
): { merge: string; text: string } | null {
  if (grid.length < 3) return null
  const spanning = merges.find((m) => {
    const box = refBox(m.replace(/\$/g, ''))
    return !!box && box.top === firstRow && box.right > box.left
  })
  if (!spanning) return null

  const top = grid[0] ?? []
  const filled = [...top.entries()].filter(([, c]) => !!c) as Array<[number, RawCell]>
  if (filled.length !== 1) return null
  if (familyOf(kindOf(filled[0][1], styles)) !== 'text') return null

  // Every column with data under the title has to be named by the row below
  // it, or that row is not a header either and nothing here is safe.
  const used = new Set<number>()
  for (let r = 1; r < grid.length; r++) {
    for (const [ci, c] of (grid[r] ?? []).entries()) if (c) used.add(ci)
  }
  if (used.size < 2) return null
  const second = grid[1] ?? []
  for (const ci of used) {
    const c = second[ci]
    if (!c || familyOf(kindOf(c, styles)) !== 'text') return null
  }
  return { merge: spanning, text: cellText(filled[0][1], [], styles, false) }
}

/**
 * Is the first row a header? Returns where the DATA starts (1 = yes, 0 = no).
 *
 * The test is not "row 1 is all strings" — a column of country names is all
 * strings too. It is that row 1 is all strings AND the rows below it are not,
 * i.e. row 1 looks different from its column. A sheet that is entirely text has
 * no evidence either way, and there the header assumption is right far more
 * often than not (it is what someone typed at the top), so it wins — but the
 * caller reports the no-header decision when it goes the other way, which is
 * the case where the reader loses a row of data to a header if we guess wrong.
 */
function decideHeader(
  head: Array<RawCell | undefined>, grid: Array<Array<RawCell | undefined>>,
  styles: Styles, forced?: boolean,
): { start: number; sure: boolean } {
  if (forced !== undefined) return { start: forced ? 1 : 0, sure: true }
  const filled = head.filter(Boolean) as RawCell[]
  if (!filled.length || grid.length < 2) return { start: filled.length ? 1 : 0, sure: true }
  const allText = filled.every((c) => familyOf(kindOf(c, styles)) === 'text')
  if (!allText) return { start: 0, sure: true }
  // Any non-text below means row 1 is describing rather than being data, and
  // that IS evidence.
  for (let r = 1; r < Math.min(grid.length, 25); r++) {
    for (const c of grid[r] ?? []) {
      const f = c ? familyOf(kindOf(c, styles)) : 'blank'
      if (f !== 'text' && f !== 'blank') return { start: 1, sure: true }
    }
  }
  // Text above text. No evidence at all, and the caller says so.
  return { start: 1, sure: false }
}

// --- export ---------------------------------------------------------------------

export interface XlsxExportOpts {
  /** Timestamp for the ZIP entries. Fixed by default so exports are diffable. */
  at?: Date
  /**
   * sheetId → (columnId → computed values, in canonical row order).
   *
   * A FORMULA COLUMN HAS NO STORED VALUES — that is the point of it (model.ts:
   * storing them would let a file carry a number that disagrees with the
   * expression that produced it) — so an export that does not receive them
   * writes blanks and says so. The editor hands `grid.computed` in, exactly as
   * it does for charts.
   */
  computed?: Record<string, Map<string, unknown[]>>
  /** Skip DEFLATE (rig only). */
  store?: boolean
}

export interface XlsxExportResult {
  bytes: Uint8Array
  findings: XlsxFinding[]
}

const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const CT = 'http://schemas.openxmlformats.org/package/2006/content-types'
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

/**
 * A sheet name Excel will accept.
 *
 * Excel does not warn about a bad sheet name — it refuses to open the file, or
 * "repairs" it, which is the same thing with an extra dialog. The rules are:
 * 1–31 characters, none of `[]:*?/\`, not starting or ending with an
 * apostrophe, and unique within the workbook.
 */
function safeSheetName(name: string, taken: Set<string>): string {
  let s = (name || 'Sheet').replace(/[[\]:*?/\\]/g, '-').replace(/^'+|'+$/g, '').trim()
  if (!s) s = 'Sheet'
  s = s.slice(0, 31)
  if (taken.has(s.toLowerCase())) {
    let k = 2
    let t = `${s.slice(0, 28)} ${k}`
    while (taken.has(t.toLowerCase())) { k++; t = `${s.slice(0, 28)} ${k}` }
    s = t
  }
  taken.add(s.toLowerCase())
  return s
}

/**
 * The style table, built as we go: one xf per (format code, appearance) pair.
 *
 * IT CARRIES APPEARANCE BECAUSE THE IMPORT DOES. Bold, colour, background and
 * borders now arrive from a workbook (see `CellLook`), and an exporter that
 * dropped them would have turned one silent loss into a round trip that loses
 * them on the way back out — the same finding, one door along. What dash holds
 * per cell is what goes out; what dash does not hold (font family, size,
 * per-edge weights) never came in.
 */
interface Paint {
  bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean
  font?: string; size?: number; valign?: string
  color?: string; bg?: string
  border?: string; borderColor?: string; borderStyle?: string
  /** written only by the spreadsheet path (`writeGridSheet`), so a dataset's
   *  export is what it was */
  align?: 'left' | 'center' | 'right'; wrap?: boolean
  /** may be changed on a protected sheet */
  open?: boolean
}

/** `#rrggbb` → Excel's opaque ARGB. Anything else is not a colour we wrote. */
const argb = (c: unknown): string | undefined =>
  (typeof c === 'string' && /^#[0-9A-Fa-f]{6}$/.test(c) ? `FF${c.slice(1).toUpperCase()}` : undefined)

/** The appearance an override asks for, or undefined for a plain cell. */
function paintOf(over: CellOverride | undefined): Paint | undefined {
  if (!over) return undefined
  const p: Paint = {}
  if (over.bold === true) p.bold = true
  if (over.italic === true) p.italic = true
  if (over.underline === true) p.underline = true
  if (over.strike === true) p.strike = true
  const font = fontName(over.font), size = fontSize(over.size)
  if (font) p.font = [...font].slice(0, 31).join('').slice(0, 31).replace(/[\ud800-\udbff]$/, '') // (Excel takes no longer name)
  if (size !== null && size !== USUAL) p.size = size
  if (over.valign === 'top' || over.valign === 'middle' || over.valign === 'bottom') p.valign = over.valign
  const color = argb(over.color)
  if (color) p.color = color
  const bg = argb(over.bg)
  if (bg) p.bg = bg
  if (typeof over.border === 'string' && over.border) {
    p.border = over.border
    const bc = argb(over.borderColor)
    if (bc) p.borderColor = bc
    if (over.borderStyle === 'dashed' || over.borderStyle === 'dotted') p.borderStyle = over.borderStyle
  }
  return Object.keys(p).length ? p : undefined
}

const EDGE_TAG: Record<string, string> = { t: 'top', r: 'right', b: 'bottom', l: 'left' }

class StyleBook {
  codes: string[] = []
  /** index 0 is the default font; every other entry is one an xf asked for. */
  private fonts: Paint[] = [{}]
  /** index 0 = none and index 1 = gray125 are REQUIRED by Excel; solid fills
   *  start at 2. Getting this wrong is the repair dialog. */
  private fills: Array<string | undefined> = [undefined, undefined]
  private borders: Paint[] = [{}]
  xfs: Array<{ fmt: number; font: number; fill: number; border: number; align?: string; valign?: string; wrap?: boolean; open?: boolean }> =
    [{ fmt: 0, font: 0, fill: 0, border: 0 }]
  private seen = new Map<string, number>()
  private fontAt = new Map<string, number>()
  private fillAt = new Map<string, number>()
  private borderAt = new Map<string, number>()

  constructor() { this.seen.set('|', 0) }

  /** conditional formats' styles (condfmtxlsx.ts), deduplicated */
  private dxfList: string[] = []
  dxf(style: CellStyle | undefined): number {
    const x = dxfXml(style) || '<dxf/>'
    const at = this.dxfList.indexOf(x)
    return at >= 0 ? at : this.dxfList.push(x) - 1
  }

  /** The cellXfs index for a format code (`''` = General) and an appearance. */
  at(code: string, paint?: Paint): number {
    const sig = paint
      ? `${paint.bold ? 'b' : ''}${paint.italic ? 'i' : ''}${paint.underline ? 'u' : ''}` +
        `${paint.strike ? 's' : ''}|${paint.font ?? ''}|${paint.size ?? ''}|${paint.valign ?? ''}|${paint.color ?? ''}|${paint.bg ?? ''}|${paint.border ?? ''}|${paint.borderColor ?? ''}|${paint.borderStyle ?? ''}` +
        (paint.align || paint.wrap || paint.open ? `|${paint.align ?? ''}|${paint.wrap ? 'w' : ''}|${paint.open ? 'o' : ''}` : '')
      : ''
    const key = `${code}|${sig}`
    const hit = this.seen.get(key)
    if (hit !== undefined) return hit
    let fmt = 0
    if (code) {
      const i = this.codes.indexOf(code)
      fmt = code === SYSTEM_DATE ? 14 : code === SYSTEM_DATE_TIME ? 22 : 164 + (i >= 0 ? i : this.codes.push(code) - 1)
    }
    const at = this.xfs.push({
      fmt,
      font: this.font(paint),
      fill: this.fill(paint),
      border: this.border(paint),
      ...(paint?.align ? { align: paint.align } : {}),
      ...(paint?.valign ? { valign: paint.valign === 'middle' ? 'center' : paint.valign } : {}),
      ...(paint?.wrap ? { wrap: true } : {}),
      ...(paint?.open ? { open: true } : {}),
    }) - 1
    this.seen.set(key, at)
    return at
  }

  private font(p?: Paint): number {
    if (!p || (!p.bold && !p.italic && !p.underline && !p.strike && !p.color && !p.font && !p.size)) return 0
    const key = `${p.bold ? 'b' : ''}${p.italic ? 'i' : ''}${p.underline ? 'u' : ''}${p.strike ? 's' : ''}|${p.color ?? ''}|${p.size ?? ''}|${p.font ?? ''}`
    const hit = this.fontAt.get(key)
    if (hit !== undefined) return hit
    const at = this.fonts.push({
      bold: p.bold, italic: p.italic, underline: p.underline, strike: p.strike, color: p.color, font: p.font, size: p.size,
    }) - 1
    this.fontAt.set(key, at)
    return at
  }

  private fill(p?: Paint): number {
    if (!p?.bg) return 0
    const hit = this.fillAt.get(p.bg)
    if (hit !== undefined) return hit
    const at = this.fills.push(p.bg) - 1
    this.fillAt.set(p.bg, at)
    return at
  }

  private border(p?: Paint): number {
    if (!p?.border) return 0
    const key = `${p.border}|${p.borderColor ?? ''}|${p.borderStyle ?? ''}`
    const hit = this.borderAt.get(key)
    if (hit !== undefined) return hit
    const at = this.borders.push({
      border: p.border, borderColor: p.borderColor, borderStyle: p.borderStyle,
    }) - 1
    this.borderAt.set(key, at)
    return at
  }

  xml(): string {
    const numFmts = this.codes.length
      ? `<numFmts count="${this.codes.length}">${this.codes.map((c, i) =>
        `<numFmt numFmtId="${164 + i}" formatCode="${escapeXml(c)}"/>`).join('')}</numFmts>`
      : ''
    const fonts = this.fonts.map((f) =>
      `<font>${f.bold ? '<b/>' : ''}${f.italic ? '<i/>' : ''}${f.strike ? '<strike/>' : ''}${f.underline ? '<u/>' : ''}` +
      `<sz val="${f.size ?? USUAL}"/>${f.color ? `<color rgb="${f.color}"/>` : ''}<name val="${escapeXml(f.font ?? 'Calibri')}"/></font>`).join('')
    const fills = this.fills.map((f, i) =>
      `<fill><patternFill patternType="${i === 1 ? 'gray125' : f ? 'solid' : 'none'}">` +
      `${f ? `<fgColor rgb="${f}"/><bgColor indexed="64"/>` : ''}</patternFill></fill>`).join('')
    const borders = this.borders.map((b) => {
      const style = b.borderStyle === 'dashed' ? 'dashed' : b.borderStyle === 'dotted' ? 'dotted' : 'thin'
      const edge = (letter: string): string => {
        const tag = EDGE_TAG[letter]
        return (b.border ?? '').includes(letter)
          ? `<${tag} style="${style}">${b.borderColor ? `<color rgb="${b.borderColor}"/>` : ''}</${tag}>`
          : `<${tag}/>`
      }
      return `<border>${edge('l')}${edge('r')}${edge('t')}${edge('b')}<diagonal/></border>`
    }).join('')
    // The counts and the two fills are not decoration. Excel requires at least
    // the `none` and `gray125` fills and a `cellStyleXfs` entry; a styles part
    // missing either is the single most common cause of the repair dialog.
    return `${DECL}<styleSheet xmlns="${MAIN_NS}">${numFmts}` +
      `<fonts count="${this.fonts.length}">${fonts}</fonts>` +
      `<fills count="${this.fills.length}">${fills}</fills>` +
      `<borders count="${this.borders.length}">${borders}</borders>` +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${this.xfs.length}">${this.xfs.map((x) =>
        `<xf numFmtId="${x.fmt}" fontId="${x.font}" fillId="${x.fill}" borderId="${x.border}" xfId="0"` +
        `${x.fmt ? ' applyNumberFormat="1"' : ''}${x.font ? ' applyFont="1"' : ''}` +
        `${x.fill ? ' applyFill="1"' : ''}${x.border ? ' applyBorder="1"' : ''}` +
        (x.align || x.valign || x.wrap || x.open
          ? `${x.align || x.valign || x.wrap ? ' applyAlignment="1"' : ''}${x.open ? ' applyProtection="1"' : ''}>${x.align || x.valign || x.wrap ? `<alignment${x.align ? ` horizontal="${x.align}"` : ''}${x.valign ? ` vertical="${x.valign}"` : ''}${x.wrap ? ' wrapText="1"' : ''}/>` : ''}${x.open ? '<protection locked="0"/>' : ''}</xf>`
          : '/>')).join('')}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      `<dxfs count="${this.dxfList.length}">${this.dxfList.join('')}</dxfs></styleSheet>`
  }
}

/** The number format a column should carry in Excel. The author's own
 *  `Column.format` wins — model.ts says it is an Excel-style pattern and it is
 *  DOCUMENT data, so passing it through is both correct and free. */
function formatFor(col: Column, timed = false): string {
  const own = excelPattern(col.format)
  if (own) return own
  switch (col.type) {
    // ISO, deliberately: `mm/dd/yyyy` renders as 4 March in half the world and
    // 3 April in the other half, and the export is what someone else opens.
    // A column holding a TIME OF DAY anywhere says so in its pattern: the
    // serial carries the time either way, but a date-only pattern hides it in
    // Excel and makes the re-import read the column as days (and drop it).
    case 'date': return timed ? 'yyyy-mm-dd hh:mm:ss' : 'yyyy-mm-dd'
    case 'percent': return '0.0%'
    case 'money': return moneyFormat(col.unit)
    default: return ''
  }
}

const SYMBOL: Record<string, string> = { USD: '$', GBP: '£', EUR: '€', JPY: '¥', INR: '₹' }

const moneyFormat = (unit: unknown): string => {
  const u = typeof unit === 'string' ? unit.toUpperCase() : ''
  const sym = SYMBOL[u]
  if (sym) return `"${sym}"#,##0.00`
  return u ? `#,##0.00" ${u}"` : '#,##0.00'
}

/** Shared-string table, built while the sheets are written. */
class Strings {
  list: string[] = []
  private at = new Map<string, number>()
  total = 0

  id(s: string): number {
    this.total++
    const hit = this.at.get(s)
    if (hit !== undefined) return hit
    const i = this.list.push(s) - 1
    this.at.set(s, i)
    return i
  }

  xml(): string {
    return `${DECL}<sst xmlns="${MAIN_NS}" count="${this.total}" uniqueCount="${this.list.length}">` +
      this.list.map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`).join('') +
      '</sst>'
  }
}

const AGG_FN: Record<string, string> = {
  sum: 'SUM', avg: 'AVERAGE', count: 'COUNT', min: 'MIN', max: 'MAX',
}

/**
 * Write a dash workbook as .xlsx.
 *
 * WHAT IS EXPORTED AS A FORMULA AND WHAT IS EXPORTED AS A NUMBER, which is the
 * one judgement call in here:
 *
 *   PER-CELL formulas (`CellOverride.f`) go out as formulas. They are already
 *   A1 expressions in Excel's own syntax; the only change they need is a
 *   one-row shift, because dash's row 0 is the first DATA row and Excel's row 1
 *   is the header.
 *
 *   COLUMN formulas go out as VALUES. A dash column expression names columns by
 *   IDENTITY and evaluates over vectors — `Value / SUM(Value)` is one
 *   expression over a whole column — and Excel has no such thing. Translating
 *   it per row is possible for simple arithmetic and stops being possible the
 *   moment the expression uses anything whose Excel counterpart differs even
 *   slightly. A translation that is right 95% of the time produces a workbook
 *   that is wrong 5% of the time and says nothing, which is the failure mode
 *   this whole codebase is organised against. So the numbers go out, and a
 *   finding says the expression did not.
 */
/** The workbook's names, which its formulas use, in Excel's coordinates. */
function namesXml(doc: DashDoc, refs: ExcelRefs, more: readonly string[] = []): string {
  const out: string[] = [...more]
  for (const [name, d] of Object.entries(doc.names ?? {})) {
    if (/^_xlnm\./i.test(name)) continue // (Excel's own, written above)
    if (validateDefinedName(name)) continue
    let body: string | undefined
    const kept = d?.xlsx && typeof d.xlsx.was === 'string' && d.xlsx.now === d.ref && QUALIFIED_REF.test(d.xlsx.was) ? refs.renamed.reduce((f, r) => renameSheetRefs(f, r.from, r.to), d.xlsx.was) : null
    if (typeof d?.ref === 'string' && d.ref.trim()) body = mapRefs(kept ?? toExcelFormula(d.ref.trim(), '', refs), (u) => {
      const pin = (r: typeof u.from): string => formatRef({ ...r, absCol: true, absRow: true }), at = u.text.lastIndexOf('!') + 1
      if (u.to?.twice) return qualify(u.sheet, `${pin(u.from)}:${pin(u.to)}`, true)
      if (u.whole) return u.text.slice(0, at) + u.text.slice(at).split('$').join('').split(':').map((x) => `$${x}`).join(':')
      return u.text.slice(0, at) + pin(u.from) + (u.to ? `:${pin(u.to)}` : '')
    })
    else if (typeof d?.v === 'number' && Number.isFinite(d.v)) body = String(d.v)
    else if (typeof d?.v === 'string') body = `"${d.v.split('"').join('""')}"`
    if (body && !(typeof d.ref === 'string' && !body.includes('!'))) out.push(`<definedName name="${escapeXml(name)}">${escapeXml(body)}</definedName>`)
  }
  return out.length ? `<definedNames>${out.join('')}</definedNames>` : ''
}

/**
 * A duration is seconds here and a part of a day in Excel: an hour and a half went out as 5400, under no format. It goes out as Excel
 * writes it, 1:30:00, unless a formula counts with the column: that would come to another number, so then it stays seconds, and is said.
 */
function durationsAsDays(doc: DashDoc, opts: XlsxExportOpts, findings: XlsxFinding[]): { doc: DashDoc; opts: XlsxExportOpts } {
  const has = (s: DashDoc['sheets'][number]): s is TableSheet => s.kind === 'table' && (s as TableSheet).columns.some((c) => c.kind === 'duration')
  if (!doc.sheets.some(has)) return { doc, opts }
  // Rather once too often: anything that calculates on the sheet itself; a name or a formula, rule or colour elsewhere that has the
  // sheet's or the table's name in it; and whatever points at the sheet by its id (a chart, a link, a rollup).
  const texts = (x: unknown, l: string[]): string[] => {
    if (Array.isArray(x)) for (const y of x) texts(y, l)
    else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) { if (typeof y === 'string' && /^(?:f|formula|expr|xlsxF|ref)$/.test(k)) l.push(y.replace(/''/g, "'").toLowerCase()); else texts(y, l) }
    return l
  }
  const beside = doc.sheets.map((s) => { const { data: _d, comments: _c, ...rest } = s as TableSheet; return { id: s.id, says: texts(rest, []), json: JSON.stringify(rest) } }), named = texts(doc.names ?? {}, [])
  const computed = { ...opts.computed }
  const sheets = doc.sheets.map((s) => {
    if (!has(s)) return s
    const words = [s.name, s.tableName ?? ''].filter(Boolean).map((w) => w.toLowerCase()), own = beside.find((x) => x.id === s.id)!, any = [...named, ...beside.flatMap((x) => x.says)]
    const read = own.says.length > 0 || (s.placed !== undefined && any.length > 0) || any.some((f) => words.some((w) => f.includes(w))) || beside.some((x) => x.id !== s.id && x.json.includes(JSON.stringify(s.id)))
    const days = s.columns.filter((c) => {
      if (c.kind !== 'duration') return false
      const ruled = c.validate !== undefined || (s.condfmt as Record<string, unknown> | undefined)?.[c.id] !== undefined
      const below = opts.computed?.[s.id]?.get(c.id)?.some((v) => typeof v === 'number' && v < 0) || Array.from({ length: s.rids.reduce((k, [, x]) => k + x, 0) }, (_, r) => readCell(s.data[c.id], r)).some((v) => typeof v === 'number' && v < 0) || Object.entries(s.cells ?? {}).some(([k, x]) => k.startsWith(`${c.id}:`) && typeof x?.v === 'number' && x.v < 0)
      if (!read && !ruled && !below) return true
      findings.push({ code: 'as-seconds', sheet: s.name, column: c.name, message: t('“{column}” goes out as seconds, not as 1:30:00: formulas or rules may read it, or it has negative times, which Excel does not show. The numbers are the same as here.', { column: c.name }) })
      return false
    })
    if (!days.length) return s
    const ids = new Set(days.map((c) => c.id)), day = (v: unknown): unknown => (typeof v === 'number' ? v / 86400 : v)
    const data = { ...s.data }, n = s.rids.reduce((k, [, c]) => k + c, 0)
    for (const id of ids) if (data[id]) data[id] = { enc: 'raw', v: Array.from({ length: n }, (_, r) => day(readCell(s.data[id], r)) as number | null) }
    const cells = s.cells && Object.fromEntries(Object.entries(s.cells).map(([k, c]) => [k, ids.has(k.slice(0, k.lastIndexOf(':'))) && c && 'v' in c ? { ...c, v: day(c.v) } : c]))
    if (computed[s.id]) computed[s.id] = new Map([...computed[s.id]].map(([id, l]) => [id, ids.has(id) ? l.map(day) : l]))
    return { ...s, data, ...(cells ? { cells } : {}), columns: s.columns.map((c) => { if (!ids.has(c.id)) return c; const { kind: _k, ...rest } = c; return { ...rest, type: 'number' as const, format: '[h]:mm:ss' } }) }
  })
  return { doc: { ...doc, sheets }, opts: { ...opts, computed } }
}

export async function exportXlsx(
  doc: DashDoc, opts: XlsxExportOpts = {},
): Promise<XlsxExportResult> {
  // Links, lookups and rollups are derived: their stored vectors hold record
  // ids or nothing, which is not what the reader sees or what Excel can use.
  const derived = doc.sheets.filter((x): x is TableSheet => x.kind === 'table' && !opts.computed?.[x.id]
    && (hasOwnFormulas(x) || x.columns.some((c) => c.kind === 'link' || c.kind === 'lookup' || c.kind === 'rollup')))
  if (derived.length) opts = { ...opts, computed: { ...opts.computed, ...Object.fromEntries(derived.map((x) => [x.id, seenColumns(doc, x)])) } }
  const findings: XlsxFinding[] = []
  // A pivot goes out as the values it shows now, on a plain sheet in its place.
  const calculated = doc.sheets.some((s) => { const spec = readPivotSpec(s); return !!spec && !!pivotCells(spec) }) ? calculateAll(doc) : undefined
  const pivots = pivotsAsSheets(doc, (id) => calculated?.get(id)?.values, (s) => opts.computed?.[s.id] ?? seenColumns(doc, s), (id) => placedList(doc, id).map((j) => ({ name: j.table.name, ...j.rect })))
  doc = pivots.doc
  if (pivots.plain.length) findings.push({ code: 'pivot-values', message: t('Pivots go out as the values they show now, on a plain sheet, without the pivot itself: {names}.', { names: pivots.plain.join(', ') }) })
  if (pivots.none.length) findings.push({ code: 'part-dropped', message: t('Pivots that show nothing here are not in the export, because what they are made from is gone or they have no value: {names}.', { names: pivots.none.join(', ') }) })
  for (const p of pivots.large) findings.push({ code: 'part-dropped', sheet: p.name, message: t('The pivot “{sheet}” is larger than a sheet in Excel. Left out of the export at its end: {rows} rows and {cols} columns.', { sheet: p.name, rows: p.rows, cols: p.cols }) })
  ;({ doc, opts } = durationsAsDays(doc, opts, findings))
  // A table placed on a spreadsheet goes out where it sits, as cells: written
  // as a sheet of its own, the formulas around it summed blanks.
  // What this file will not carry, said for each sheet it is true of.
  for (const s of doc.sheets) {
    const { long, kept } = s.kind === 'canvas' ? outlineRows(s as CanvasSheet) : { long: 0, kept: [] }
    if (long && kept.length) findings.push({ code: 'groups-dropped', sheet: s.name, message: t('“{sheet}” hides or groups rows far below its last filled one, more than an export carries ({n}). Those are shown.', { sheet: s.name, n: long }) })
    else if (long) findings.push({ code: 'groups-dropped', sheet: s.name, message: t('“{sheet}” has more grouped or hidden rows than an export carries ({n}). They are shown, without their groups.', { sheet: s.name, n: long }) })
    if (hasProtection(s) && (!guardXml(s) || protectedRanges(s).length)) findings.push({ code: 'protection-dropped', sheet: s.name, message: t('“{sheet}” is protected in this workbook. The exported copy is not.', { sheet: s.name }) })
  }
  // Of a dataset's chart and the dashboards there is nothing in Excel to write yet.
  if (doc.chart) findings.push({ code: 'chart-dropped', message: t('The chart of a dataset is not in the export. A chart that sits on a spreadsheet is.') })
  if (doc.views?.length) findings.push({ code: 'chart-dropped', message: t('Dashboards are not in the export.') })
  if (doc.story?.steps?.length) findings.push({ code: 'part-dropped', message: t('The story is not in the export.') })
  const said = doc.sheets.reduce((n, s) => n + (s.comments?.length ?? 0), 0)
  if (said) findings.push({ code: 'part-dropped', message: t('Comments are not in the export: {n}. Notes on cells are.', { n: said }) })
  const whole = doc
  const flat = flattenPlaced(doc, { formulas: true })
  doc = flat.doc
  const styles = new StyleBook()
  const strings = new Strings()
  const taken = new Set<string>()

  // Datasets AND spreadsheets, in the order the tabs show them.
  const tables = doc.sheets.filter((s): s is TableSheet | CanvasSheet =>
    s.kind === 'table' || s.kind === 'canvas')
  if (!tables.length) {
    findings.push({ code: 'sheet-skipped', message: t('This workbook has no datasets to export.') })
  }

  const sheetXml: string[] = []
  const tableXml: Array<string | undefined> = []
  const linkRels: string[][] = []
  const noted: CellNote[][] = []
  const names: string[] = []
  const filterNames: string[] = []

  // Names first, so every formula can be told what the sheets it names are
  // called in Excel and which of them count rows from a header (`ExcelRefs`).
  for (const sheet of tables) {
    const name = safeSheetName(sheet.name, taken)
    if (name !== sheet.name) {
      findings.push({
        code: 'renamed-sheet', sheet: sheet.name,
        message: t('“{sheet}” was renamed “{name}” in the export, because Excel won’t open a file whose sheet name is longer than 31 characters or contains []:*?/\\.', { sheet: sheet.name, name }),
      })
    }
    names.push(name)
  }
  // Hidden in Excel, hidden again there. One has to be shown, or Excel does not open the file.
  const states = tables.map((s) => (s.excelState === 'hidden' || s.excelState === 'veryHidden' ? s.excelState : ''))
  tables.forEach((s, i) => {
    if (!states[i]) return
    const only = i === 0 && states.every(Boolean)
    if (only) states[i] = ''
    findings.push({ code: 'hidden-sheet', sheet: s.name, message: only ? t('“{sheet}” was hidden in Excel and is shown in the export, because Excel does not open a workbook without a sheet that is shown.', { sheet: s.name }) : t('“{sheet}” was hidden in Excel and is hidden in the export too. Whoever gets the file can show it.', { sheet: s.name }) })
  })
  const asTables = new Map<string, string>()
  for (const s of tables) {
    if (s.kind !== 'table' || typeof s.tableName !== 'string' || !/^[A-Za-z_][A-Za-z0-9_.]*$/.test(s.tableName) || isAddress(s.tableName)) continue
    const cols = s.columns.map((c) => headText(c.name).trim().toLowerCase())
    if (cols.length && s.rids.length && cols.every(Boolean) && new Set(cols).size === cols.length && ![...asTables.values()].some((n) => n.toLowerCase() === s.tableName!.toLowerCase())
      && !Object.keys(doc.names ?? {}).some((n) => n.toLowerCase() === s.tableName!.toLowerCase())) asTables.set(s.id, s.tableName)
  }
  // No two tables of a file have one name, and none has that of a name or of a cell (T1 is one).
  const takenNames = new Set([...[...asTables.values()], ...Object.keys(doc.names ?? {})].map((n) => n.toLowerCase()))
  const nameFor = (wish: string): string => {
    const w = wish.trim().replace(/[^\p{L}\p{N}_.]+/gu, '_').slice(0, 200), base = /^[\p{L}_]/u.test(w) && !isAddress(w) ? w : w && /[\p{L}\p{N}]/u.test(w) ? `_${w}` : 'Table1'
    let n = base
    for (let i = 2; takenNames.has(n.toLowerCase()); i++) n = `${base}_${i}`
    takenNames.add(n.toLowerCase())
    return n
  }
  const placedTables = placedParts(flat, nameFor, findings, tables.length, styles)
  const index = tableIndex(doc, new Map()), named = new Set([...asTables.values()].map((n) => n.toLowerCase()))
  const words = documentNames(doc.names)
  const refs: ExcelRefs = {
    spelled: (src) => expandNames(src, words).expr,
    results: whole.sheets.some((s) => Object.values((s as CanvasSheet).cells ?? {}).some((c) => typeof c?.f === 'string')) ? calculateAll(whole) : undefined,
    tables: asTables,
    nameFor,
    given: placedTables.given,
    marks: placedTables.marks,
    plain: (src, sheet, row) => (src.includes('[') ? mapStructured(src, (name, spec, text) => (named.has(name.toLowerCase()) ? text : resolveStructured(index, name, spec, { sheetId: sheet, row }) ?? text)) : src),
    datasets: new Set(tables.filter((s) => s.kind === 'table').map((s) => s.name.toLowerCase())),
    renamed: tables.map((s, i) => ({ from: s.name, to: names[i] })).filter((r) => r.from !== r.to),
  }

  const drawings: Array<ChartParts | null> = tables.map((s) => (s.kind !== 'canvas' ? null
    : chartParts(whole, whole.sheets.find((x) => x.id === s.id) as CanvasSheet, (id) => { const i = tables.findIndex((x) => x.id === id); return i < 0 ? undefined : { name: names[i], down: tables[i].kind === 'table' ? 1 : 0 } })))
  drawings.forEach((d, i) => { for (const c of d?.fixed ?? []) findings.push({ code: 'chart-changed', sheet: tables[i].name, message: t('The chart “{title}” on “{sheet}” goes out with its numbers as they are now. It will not follow the cells in Excel.', { title: c, sheet: tables[i].name }) }) })
  drawings.forEach((d, i) => { for (const c of d?.dead ?? []) findings.push({ code: 'chart-dropped', sheet: tables[i].name, message: t('The chart “{title}” on “{sheet}” draws from cells that are gone, so what drew from them is not in the export.', { title: c, sheet: tables[i].name }) }) })
  for (const sheet of tables) {
    const written = sheet.kind === 'canvas'
      ? writeGridSheet(sheet, styles, strings, findings, refs)
      : writeSheet(sheet, styles, strings, opts, findings, sheetXml.length, refs)
    // (what is drawn, then the tables: Excel holds a worksheet to an order)
    const mine = placedTables.parts.filter((p) => p.on === sheet.id)
    noted.push(written.notes)
    const cut = written.notes.filter((n) => n.text.length > LONGEST_NOTE).length
    if (cut) findings.push({ code: 'part-dropped', sheet: sheet.name, message: t('Notes on “{sheet}” that are longer than Excel takes, and end earlier in the export: {n}.', { sheet: sheet.name, n: cut }) })
    const tail = (drawings[sheetXml.length]?.charts.length ? '<drawing r:id="rIdD"/>' : '') + (written.notes.length ? '<legacyDrawing r:id="rIdV"/>' : '') + (mine.length ? `<tableParts count="${mine.length}">${mine.map((p) => `<tablePart r:id="rIdP${p.id}"/>`).join('')}</tableParts>` : '')
    // (a dataset's own table comes after what is drawn, too)
    sheetXml.push(tail ? written.xml.replace(/(<tableParts count="1"><tablePart r:id="rIdT"\/><\/tableParts>)?<\/worksheet>$/, (_, own: string | undefined) => `${tail}${own ?? ''}</worksheet>`) : written.xml)
    tableXml.push(written.table)
    linkRels.push([...(written.notes.length ? [`<Relationship Id="rIdN" Type="${REL_NS}/comments" Target="../comments${sheetXml.length}.xml"/>`, `<Relationship Id="rIdV" Type="${REL_NS}/vmlDrawing" Target="../drawings/vmlDrawing${sheetXml.length}.vml"/>`] : []), ...mine.map((p) => `<Relationship Id="rIdP${p.id}" Type="${REL_NS}/table" Target="../tables/table${p.id}.xml"/>`), ...(written.links ?? [])])
    // What is printed of a spreadsheet, and its rows on every page. A dataset has a heading of its own here, on every page.
    const at = sheetXml.length - 1, prints = sheet.kind === 'canvas' ? printNamesXml(sheet.pageSetup, names[at], at) : sheet.pageSetup ? printNamesXml({ titleRows: '1:1' }, names[at], at) : ''
    if (prints) filterNames.push(prints)
    // (the name that Excel gives a filtered range, and looks for)
    if ('filter' in written && typeof written.filter === 'string') filterNames.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${sheetXml.length - 1}" hidden="1">${escapeXml(`'${names[sheetXml.length - 1].replace(/'/g, "''")}'!${written.filter}`)}</definedName>`)
  }

  const parts: ZipEntry[] = []
  const enc = new TextEncoder()
  const add = (n: string, s: string) => parts.push({ name: n, data: enc.encode(s) })

  // [Content_Types].xml FIRST — a consumer streaming the package cannot type
  // any part until it has read this one, and it is the one ordering rule OPC
  // actually states.
  add('[Content_Types].xml', `${DECL}<Types xmlns="${CT}">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    (noted.some((l) => l.length) ? '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>' : '') +
    noted.map((l, i) => (l.length ? `<Override PartName="/xl/comments${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/>` : '')).join('') +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    sheetXml.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
    tableXml.map((t, i) => (t ? `<Override PartName="/xl/tables/table${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>` : '')).join('') +
    placedTables.parts.map((p) => `<Override PartName="/xl/tables/table${p.id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`).join('') +
    drawings.map((d, i) => (d?.charts.length ? `<Override PartName="/xl/drawings/drawing${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>` +
      d.charts.map((_, k) => `<Override PartName="/xl/charts/chart${i + 1}_${k + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join('') : '')).join('') +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '</Types>')

  add('_rels/.rels', `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/>` +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '</Relationships>')

  add('docProps/core.xml',
    `${DECL}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"` +
    ' xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/"' +
    ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>${escapeXml(doc.title ?? '')}</dc:title>` +
    `<dc:creator>${escapeXml(String(doc.meta?.author ?? 'bento/dash'))}</dc:creator>` +
    '</cp:coreProperties>')

  // `fullCalcOnLoad` is why no formula cell needs a cached `<v>`: every
  // consumer recalculates on open. A cached value we did not compute would be
  // a number that disagrees with the formula beside it — the exact thing
  // model.ts refuses to store for formula columns.
  add('xl/workbook.xml', `${DECL}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">` +
    (states[0] ? `<bookViews><workbookView activeTab="${states.indexOf('')}"/></bookViews>` : '') +
    `<sheets>${names.map((nm, i) =>
      `<sheet name="${escapeXml(nm)}" sheetId="${i + 1}"${states[i] ? ` state="${states[i]}"` : ''} r:id="rId${i + 1}"/>`).join('')}</sheets>` +
    namesXml(doc, refs, filterNames) + '<calcPr calcId="0" fullCalcOnLoad="1"/></workbook>')

  add('xl/_rels/workbook.xml.rels',
    `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
    `<Relationship Id="rId${names.length + 1}" Type="${REL_NS}/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId${names.length + 2}" Type="${REL_NS}/sharedStrings" Target="sharedStrings.xml"/>` +
    '</Relationships>')

  sheetXml.forEach((x, i) => add(`xl/worksheets/sheet${i + 1}.xml`, x))
  // A table is reached through its WORKSHEET's relationships, so the rels part
  // exists only for the sheets that have one.
  tableXml.forEach((t, i) => { if (t) add(`xl/tables/table${i + 1}.xml`, t) })
  for (const p of placedTables.parts) add(`xl/tables/table${p.id}.xml`, p.xml)
  const relsXml = (list: string[]): string => `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.join('')}</Relationships>`
  sheetXml.forEach((_, i) => {
    const list = [...(tableXml[i] ? [`<Relationship Id="rIdT" Type="${REL_NS}/table" Target="../tables/table${i + 1}.xml"/>`] : []), ...(drawings[i]?.charts.length ? [`<Relationship Id="rIdD" Type="${REL_NS}/drawing" Target="../drawings/drawing${i + 1}.xml"/>`] : []), ...linkRels[i]]
    if (list.length) add(`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, relsXml(list))
  })
  let block = 1 // (Excel numbers what is drawn in blocks of 1,024, and no two sheets have one)
  noted.forEach((l, i) => { if (l.length) { const x = notesXml(l, block); block += Math.ceil((l.length + 1) / 1024); add(`xl/comments${i + 1}.xml`, x.comments); add(`xl/drawings/vmlDrawing${i + 1}.vml`, x.vml) } })
  drawings.forEach((d, i) => {
    if (!d?.charts.length) return
    add(`xl/drawings/drawing${i + 1}.xml`, DECL + d.drawing)
    add(`xl/drawings/_rels/drawing${i + 1}.xml.rels`, relsXml(d.charts.map((_, k) => `<Relationship Id="rId${k + 1}" Type="${REL_NS}/chart" Target="../charts/chart${i + 1}_${k + 1}.xml"/>`)))
    d.charts.forEach((c, k) => add(`xl/charts/chart${i + 1}_${k + 1}.xml`, DECL + c))
  })
  // styles LAST of the pair, because writing the sheets is what filled it in
  add('xl/styles.xml', styles.xml())
  add('xl/sharedStrings.xml', strings.xml())

  return { bytes: await writeZip(parts, { at: opts.at, store: opts.store }), findings }
}

/**
 * The sheet's frozen panes, read defensively — the same reading `readFrozen`
 * (rowcol.ts) does, spelled again here rather than imported, because this
 * module is the FILE layer and rowcol.ts is the editing layer. An additive
 * field can hold anything an older or hand-edited build put there, and
 * anything unreadable means "not frozen".
 */
function readFrozenPane(sheet: TableSheet | CanvasSheet): { rows: number; cols: number } {
  const f = sheet.frozen
  if (typeof f !== 'object' || f === null || Array.isArray(f)) return { rows: 0, cols: 0 }
  const o = f as Record<string, unknown>
  const num = (v: unknown): number =>
    (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)
  return { rows: num(o.rows), cols: num(o.cols) }
}

/** Does any value in a date column carry a time of day (`2026-03-04 14:30`)? */
function columnHasTime(data: ColumnData | undefined, rows: number): boolean {
  for (let r = 0; r < rows; r++) {
    const v = readCell(data, r)
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}/.test(v.trim())) return true
  }
  return false
}

/** A formula cell with what it comes to. */
function resultXml(ref: string, style: number, f: string, v: unknown, format: unknown): string {
  const open = `<c r="${ref}" s="${style}"`
  if (v === null || v === undefined || v === '') return `${open}>${f}</c>`
  if (v instanceof FormulaError) return `${open} t="e">${f}<v>${escapeXml(v.code)}</v></c>`
  if (typeof v === 'boolean') return `${open} t="b">${f}<v>${v ? 1 : 0}</v></c>`
  const n = typeof v === 'number' ? v : isTemporalPattern(format) ? numberIn(v) : null
  if (n !== null) return Number.isFinite(n) ? `${open}>${f}<v>${n}</v></c>` : `${open}>${f}</c>`
  return `${open} t="str">${f}<v>${escapeXml(String(v))}</v></c>`
}

/** Rows of one sheet, and the `ListObject` part that goes beside it. */
/** What a live formula needs to know about the OTHER sheets to be spelled in
 *  Excel's coordinates — see `toExcelFormula`. */
interface ExcelRefs {
  /** lower-cased names of the DATASET sheets: their row 1 is a header in Excel */
  datasets: ReadonlySet<string>
  /** sheets `safeSheetName` had to rename on the way out */
  renamed: ReadonlyArray<{ from: string; to: string }>
  /** what every formula comes to, for the programs that show a file without working it out */
  results?: ReadonlyMap<string, CellRecalc>
  /** a formula with the workbook's names written out */
  spelled(src: string): string
  /** the sheets that go out as an Excel table, by id: what it is called there */
  tables: ReadonlyMap<string, string>
  /** a name for a table that no other in the file has */
  nameFor(wish: string): string
  /** a formula that goes out as it is, and what it came to: by sheet, by cell (the calculated columns of a table on a spreadsheet) */
  given: ReadonlyMap<string, ReadonlyMap<string, { f: string; v: unknown }>>
  /** the rules and colours of the tables on a spreadsheet, by its id */
  marks: ReadonlyMap<string, Marks>
  /** `Sales[Amount]` as cells, for a formula at this row of this sheet, where Excel gets no such table */
  plain(src: string, sheet: string, row: number): string
}

/**
 * A live dash formula (no `=`) as Excel must read it, from a formula on sheet
 * `self`.
 *
 * TWO COORDINATE SYSTEMS. A dataset's address counts DATA rows (`Data!B1` is
 * its first data row, cellformula.ts `rowBaseOf`); the worksheet a dataset
 * becomes has its header in row 1. So every reference INTO a dataset —
 * unqualified on the dataset itself, or `Data!B1` from anywhere, a
 * spreadsheet included — moves down one row, `$` or not (the `$` pins a
 * reference against copying, not against the sheet growing a header). A
 * spreadsheet's B9 is Excel's B9 and stays. Without this a spreadsheet's
 * `=SUM(Data!B1:B3)` reached Excel as the header plus two values.
 *
 * Then a sheet the export had to rename is respelled in every qualifier, so
 * `'A very long name…'!A1` does not become a `#REF!` in Excel.
 */
function toExcelFormula(body: string, self: string, refs: ExcelRefs): string {
  let out = mapRefs(body, (u) => {
    if (!refs.datasets.has((u.sheet ?? self).toLowerCase())) return u.text
    // Only the rows move, `$` or not. (An end at the last row stays there: `A2:A1048576` goes on to the end.)
    const down = (r: typeof u.from): typeof u.from => ({ ...r, absRow: false, absCol: true }), was = u.to ?? u.from
    if (u.whole === 'col') return u.text
    const to = moveSpan(down(u.from), down(was), 1, 0)
    if (!to) return REF_ERR
    const a = { ...u.from, row: to[0].row }, b = { ...was, row: to[1].row }
    // The qualifier exactly as written (`'Data'!` stays quoted).
    const text = u.to ? formatSpan(a, b, u.whole) : formatRef(a), bang = u.sheet === undefined ? -1 : u.text.lastIndexOf('!')
    return u.to?.twice || bang < 0 ? qualify(u.sheet, text, u.to?.twice) : `${u.text.slice(0, bang + 1)}${text}`
  })
  for (const r of refs.renamed) out = renameSheetRefs(out, r.from, r.to)
  return out
}

/** `<f>` for a formula Excel holds as an ARRAY block: `t="array"` with the
 *  block re-anchored on the cell it is written to (the block's SIZE is what
 *  the import kept). An unreadable block is no array. */
function arrayRef(at: string, block: unknown): string | undefined {
  if (typeof block !== 'string') return undefined
  const b = refBox(block.replace(/\$/g, ''))
  const a = parseRef(at)
  if (!b || !a) return undefined
  const h = b.bottom - b.top
  const w = b.right - b.left
  if (a.row + h >= SHEET_MAX_ROWS || a.col + w >= SHEET_MAX_COLS) return undefined
  return h || w ? `${at}:${colToLetters(a.col + w)}${a.row + h + 1}` : at
}
const formulaXml = (body: string, at: string, block: unknown): string => {
  const ref = block === undefined ? undefined : arrayRef(at, block)
  const f = escapeXml(toXlsxFormula(body)) // `_xlfn.LET(_xlpm.x, …)`, on both kinds of sheet
  return ref ? `<f t="array" ref="${ref}">${f}</f>` : `<f>${f}</f>`
}

/** Is a kept Excel source (`xlsxF`) still the cell's? Only while the value it
 *  was kept against (`xlsxV`) is the value the cell shows. A cell with no
 *  `xlsxV` predates the guard (a dataset import) and is trusted, as before. */
function xlsxStill(cell: Record<string, unknown>): boolean {
  if (!('xlsxV' in cell)) return true
  const v = cell.v ?? null
  const was = cell.xlsxV ?? null
  return v === was || (typeof v === 'number' && typeof was === 'number' && Number.isNaN(v) && Number.isNaN(was))
}

function writeSheet(
  sheet: TableSheet, styles: StyleBook, strings: Strings,
  opts: XlsxExportOpts, findings: XlsxFinding[], index: number, refs: ExcelRefs,
): { xml: string; table?: string; links?: string[]; notes: CellNote[] } {
  // Hidden columns go along, hidden, as in Excel: formulas elsewhere count on their place.
  const cols = sheet.columns, unseen = cols.filter((c) => c.hidden === true)
  if (unseen.length) findings.push({ code: 'hidden-column', sheet: sheet.name, message: t('Hidden columns of “{sheet}” are in the file, hidden there too, and anybody can show them: {list}. Delete them first if they should not go along.', { sheet: sheet.name, list: unseen.slice(0, 5).map((c) => c.name).join(', ') + (unseen.length > 5 ? ', …' : '') }) })
  const rows = sheet.rids.reduce((n, [, c]) => n + c, 0)
  const computed = opts.computed?.[sheet.id]
  const overrides = sheet.cells ?? {}
  const rids: number[] = []
  for (const [start, count] of sheet.rids) for (let i = 0; i < count; i++) rids.push(start + i)

  const headStyle = styles.at('', { bold: true })
  const timed = cols.map((c) => c.type === 'date' && !c.format && columnHasTime(sheet.data[c.id], rows))
  const colStyle = cols.map((c, i) => styles.at(formatFor(c, timed[i])))

  const out: string[] = []
  let sparklines = 0
  out.push(`<row r="1">${cols.map((c, i) =>
    `<c r="${colToLetters(i)}1" s="${headStyle}" t="s"><v>${strings.id(headText(c.name))}</v></c>`).join('')}</row>`)

  for (let r = 0; r < rows; r++) {
    const cells: string[] = []
    for (let i = 0; i < cols.length; i++) {
      const col = cols[i]
      const rid = rids[r]
      const over = overrides[`${col.id}:${rid}`]
      const ref = `${colToLetters(i)}${r + 2}`
      // A cell someone painted gets its own xf; every other cell in the column
      // shares the column's one, so a sheet with three bolded cells has three
      // extra styles rather than one per cell.
      const paint = paintOf(over)
      const style = paint ? styles.at(formatFor(col, timed[i]), paint) : colStyle[i]

      // A per-cell formula: dash's `f`, or the source an import could not make
      // live (`xlsxF`) — writing the latter back out is what closes the
      // xlsx → dash → xlsx loop without losing someone's model.
      const live = typeof over?.f === 'string' ? over.f : undefined
      const src = live ?? (typeof over?.xlsxF === 'string' ? over.xlsxF : undefined)
      if (src) {
        // Down one row — but ONLY for a live formula. `f` is written in dash
        // coordinates, where row 0 is the first DATA row, so it moves to
        // Excel's row 2. `xlsxF` is the source text an import could not make
        // live, kept verbatim in the ORIGINAL workbook's coordinates; shifting
        // it would run a cross-sheet reference through a1.ts, which cannot see
        // past the `!` and would silently renumber the other sheet's row.
        const body = live
          ? toExcelFormula(refs.plain(ownColumns(src.replace(/^=/, ''), sheet.columns, (c, text) => (rows ? `${colToLetters(c)}1:${colToLetters(c)}${rows}` : text)), sheet.id, r), sheet.name, refs)
          : src.replace(/^=/, '')
        // A cached value if dash happens to hold one. It is NOT authoritative —
        // dash computes a formula cell live and never writes the result back,
        // so what is stored underneath may be stale — but `fullCalcOnLoad`
        // means the first thing every consumer does is replace it. Emitting it
        // is what lets an xlsx → dash round trip keep a formula column's TYPE
        // instead of reading a column of empty cells as text.
        const cached = computed?.has(col.id) ? computed.get(col.id)![r] : over && 'v' in over ? over.v : readCell(sheet.data[col.id], r)
        // SPARKLINE is Sheets', not Excel's: the text goes out as written so
        // nothing is lost, with NO cached value (a sparkline's value is blank,
        // and a stale number under it would be a lie), and a finding says so.
        const spark = /\bSPARKLINE\s*\(/i.test(body)
        if (spark) sparklines++
        const cachedXml = spark || cached === null || cached === undefined || cached === ''
          ? '' : cachedValue(cached, col.type)
        cells.push(`<c r="${ref}" s="${style}">${formulaXml(body, ref, live ? (live === over?.xlsxF && over.xlsxArray) || refs.results?.get(sheet.id)?.arrays?.has(cellKey(r, sheet.columns.indexOf(col))) || needsArray(refs.spelled(body)) ? ref : undefined : over?.xlsxArray)}${cachedXml}</c>`)
        continue
      }

      const v = over && 'v' in over ? over.v
        : computed?.has(col.id) ? computed.get(col.id)![r]
          : col.formula ? undefined
            : readCell(sheet.data[col.id], r)
      const cell = col.type === 'text' && isTimeOnlyPattern(col.format) ? gridValueXml(ref, style, v, col.format, strings) : valueCell(ref, style, v, col.type, strings)
      if (cell) cells.push(cell)
    }
    if (cells.length) out.push(`<row r="${r + 2}">${cells.join('')}</row>`)
  }

  if (sparklines) {
    findings.push({
      code: 'formula-not-live', sheet: sheet.name,
      message: t('Cells on “{sheet}” use SPARKLINE, which Excel doesn’t have. The formulas were exported as written, with no value, and Excel shows #NAME? there until they are replaced with its own sparklines (Insert ▸ Sparklines).', { sheet: sheet.name }),
    })
  }

  for (const col of cols) {
    if (col.formula && !computed?.has(col.id)) {
      findings.push({
        code: 'formula-column', sheet: sheet.name, column: col.name,
        message: t('“{column}” is a formula column ({formula}) and its values weren’t available, so it was exported empty. Excel has no whole-column formulas — export from the editor, where the values are calculated.', { column: col.name, formula: col.formula }),
      })
    } else if (col.formula) {
      findings.push({
        code: 'formula-column', sheet: sheet.name, column: col.name,
        message: t('“{column}” is a formula column ({formula}). Excel has no whole-column formulas, so its values were exported instead.', { column: col.name, formula: col.formula }),
      })
    }
  }

  // The totals row. Written as real SUM/AVERAGE formulas over the data range
  // AND with the value we computed, so it reads correctly before a recalc.
  let totalsXml = ''
  if (sheet.totals && Object.keys(sheet.totals).length && rows) {
    const cells: string[] = []
    cols.forEach((col, i) => {
      const spec = sheet.totals![col.id]
      if (!spec) return
      const ref = `${colToLetters(i)}${rows + 2}`
      const range = `${colToLetters(i)}2:${colToLetters(i)}${rows + 1}`
      if (typeof spec === 'object' && typeof spec.f === 'string') {
        cells.push(`<c r="${ref}" s="${colStyle[i]}"><f>${escapeXml(toXlsxFormula(spec.f.replace(/^=/, '')))}</f></c>`)
        return
      }
      const fn = AGG_FN[spec as string]
      if (!fn) return
      const nums: number[] = []
      for (let r = 0; r < rows; r++) {
        const raw = computed?.has(col.id) ? computed.get(col.id)![r] : readCell(sheet.data[col.id], r)
        const n = typeof raw === 'number' ? raw : Number(raw)
        if (Number.isFinite(n) && raw !== null && raw !== '') nums.push(n)
      }
      // MIN/MAX BY LOOP, never `Math.min(...nums)`: `nums` holds one entry per
      // ROW, a spread is one argument per entry, and the engine throws
      // `RangeError: Maximum call stack size exceeded` past ~125k of them
      // (condfmt.ts:52). Exporting a large workbook is precisely when this
      // fires, and the throw escapes the whole export rather than spoiling one
      // total. Seeded at ±Infinity so an all-blank column still reduces to the
      // non-finite value the `shown` line below already turns into 0.
      const extreme = (want: 'MIN' | 'MAX'): number => {
        let acc = want === 'MIN' ? Infinity : -Infinity
        for (const n of nums) {
          if (want === 'MIN' ? n < acc : n > acc) acc = n
        }
        return acc
      }
      const value = fn === 'SUM' ? nums.reduce((a, b) => a + b, 0)
        : fn === 'AVERAGE' ? (nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0)
          : fn === 'COUNT' ? nums.length
            : fn === 'MIN' ? extreme('MIN') : extreme('MAX')
      const shown = Number.isFinite(value) ? value : 0
      cells.push(`<c r="${ref}" s="${colStyle[i]}"><f>${fn}(${range})</f><v>${shown}</v></c>`)
    })
    if (cells.length) totalsXml = `<row r="${rows + 2}">${cells.join('')}</row>`
  }

  const widths = cols.map((c, i) => (typeof c.w === 'number' && c.w > 0) || c.hidden === true
    ? `<col min="${i + 1}" max="${i + 1}" width="${typeof c.w === 'number' && c.w > 0 ? Math.max(2, (c.w - 5) / 7).toFixed(2) : '8.43'}" customWidth="1"${c.hidden === true ? ' hidden="1"' : ''}/>`
    : '').join('')

  // DATA VALIDATION, out as well as in — which is the whole of what makes a
  // round trip survive. `<dataValidations>` sits AFTER `<sheetData>` in the
  // CT_Worksheet sequence; Excel refuses to open a file that puts it before,
  // with the same "unreadable content" dialog it gives a truncated zip, so the
  // ordering here is a hard requirement rather than tidiness.
  const dv = writeValidations(cols, rows, sheet.name, findings, function* (c) { for (let r = 0; r < rows; r++) { const over = overrides[`${c.id}:${rids[r]}`]; yield over && 'v' in over ? over.v : readCell(sheet.data[c.id], r) } })

  // CONDITIONAL FORMATTING sits BEFORE `<dataValidations>` in CT_Worksheet.
  const cf = writeCondFmt((sheet as { condfmt?: unknown }).condfmt, cols, rows, (st) => styles.dxf(st), isoToSerial)
  if (cf.skipped) {
    findings.push({
      code: 'conditional-format', sheet: sheet.name,
      message: t('Conditional formatting rules on “{sheet}” left out of the file, having no Excel equivalent here ({why}): {n}.', {
        n: cf.skipped, sheet: sheet.name, why: cf.reasons.join(', '),
      }),
    })
  }

  // THE FROZEN PANE. The header is always pinned — that is what a dataset
  // does, and every workbook this ever wrote said `ySplit="1"` — so what goes
  // out is the header PLUS whatever rows the author froze, and `frozen.cols`
  // as the column split. The `topLeftCell` has to agree with both splits or
  // Excel opens the sheet scrolled somewhere nobody asked for.
  const fz = readFrozenPane(sheet)
  const ySplit = 1 + fz.rows
  const pane = `<pane${fz.cols ? ` xSplit="${fz.cols}"` : ''} ySplit="${ySplit}"` +
    ` topLeftCell="${colToLetters(fz.cols)}${ySplit + 1}"` +
    ` activePane="${fz.cols ? 'bottomRight' : 'bottomLeft'}" state="frozen"/>`

  const lastRow = rows + (totalsXml ? 2 : 1)

  // THE TOTALS ROW GOES OUT AS A TABLE PROPERTY, not only as a row of SUM()s.
  // Excel's totals row belongs to a `ListObject` — which is what a dash
  // dataset IS (docs/dash-sheet-kinds.md) — and writing only the formulas
  // means a re-import cannot tell the total from a deal, so the round trip
  // comes home flatter than it left and the total sorts into the data.
  // A web address is one to click in Excel too.
  const links = linksXml((function* () {
    for (const [i, col] of cols.entries()) if (col.kind === 'url' || col.kind === 'email') for (let r = 0; r < rows; r++) {
      const over = overrides[`${col.id}:${rids[r]}`], href = safeHref(col.kind, over && 'v' in over ? over.v : computed?.has(col.id) ? computed.get(col.id)![r] : readCell(sheet.data[col.id], r))
      if (href) yield [`${colToLetters(i)}${r + 2}`, href] as const
    }
  })(), sheet.name, findings)
  const table = totalsXml || refs.tables.has(sheet.id) ? tablePart(sheet, cols, rows, index, findings, !!totalsXml, refs.tables.get(sheet.id) ?? refs.nameFor(`Table${index + 1}`)) : undefined

  // PAGE SETUP, in schema order: `<sheetPr>` first of all, the print elements
  // after the validations and before `<tableParts>`. Both are '' for a sheet
  // with no setup, so such a sheet exports exactly as it always did.
  const print = pageSetupToXl((sheet as unknown as Record<string, unknown>).pageSetup)

  return {
    xml: `${DECL}<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">` +
      (print.sheetPr ? `<sheetPr>${print.sheetPr}</sheetPr>` : '') +
      `<dimension ref="A1:${colToLetters(Math.max(0, cols.length - 1))}${Math.max(1, lastRow)}"/>` +
      `<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>` +
      '<sheetFormatPr defaultRowHeight="15"/>' +
      (widths ? `<cols>${widths}</cols>` : '') +
      `<sheetData>${out.join('')}${totalsXml}</sheetData>${guardXml(sheet)}${cf.xml}${validations(dv)}${links.xml}${print.tail}` +
      (table ? '<tableParts count="1"><tablePart r:id="rIdT"/></tableParts>' : '') +
      '</worksheet>',
    links: links.rels,
    notes: cols.flatMap((c, i) => rids.flatMap((rid, k) => { const n = overrides[`${c.id}:${rid}`]?.note; return typeof n === 'string' && n ? [{ row: k + 1, col: i, text: n }] : [] })),
    ...(table ? { table } : {}),
  }
}

/** A sheet that is protected here is protected there, without a password. One that only warns is not: Excel would refuse. */
const guardXml = (s: TableSheet | CanvasSheet | DashDoc['sheets'][number]): string => {
  if (sheetProtection(s as CanvasSheet)?.mode !== 'block') return ''
  const said = (s as { protect?: { allow?: unknown } }).protect?.allow, allow = ALLOWED.filter((k) => Array.isArray(said) && said.includes(k))
  return `<sheetProtection sheet="1" objects="1" scenarios="1"${allow.map((k) => ` ${k}="0"`).join('')}${mayFilter(s as CanvasSheet) ? ' autoFilter="0"' : ''}/>`
}
/** What Excel may allow on a protected sheet, by the names of its attributes. dash allows none of it and keeps it (`protect.allow`). */
const ALLOWED = ['formatCells', 'formatColumns', 'formatRows', 'insertColumns', 'insertRows', 'insertHyperlinks', 'deleteColumns', 'deleteRows', 'sort', 'pivotTables'] as const

const cutTo = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`)
/** An address as Excel takes one: no sign in it that a URI may not have, and a % only before two digits. */
const V6 = /^[a-z]+:\/\/(?:[^/?#@[\]]*@)?\[[\da-f:.]+\](?::\d+)?(?=[/?#]|$)/i // (the one place where brackets stay)
const uri = (href: string): string => (V6.exec(href)?.[0] ?? '') + href.replace(V6, '').replace(/%(?![0-9A-Fa-f]{2})/g, '%25').replace(/[[\]|^`{}\\<>"\s]/g, (c) => encodeURIComponent(c))

/** As many as a worksheet of Excel's may have */
const MAX_LINKS = 65_530
/** `<hyperlinks>`, and the relationships that say where they lead. */
function linksXml(all: Iterable<readonly [string, string]>, sheet: string, findings: XlsxFinding[]): { xml: string; rels: string[] } {
  const out: string[] = [], rels: string[] = [], ids = new Map<string, string>()
  let more = 0
  for (const [ref, raw] of all) {
    const href = uri(raw)
    if (out.length >= MAX_LINKS || href.length > 2079) { more++; continue }
    let id = ids.get(href)
    if (!id) { id = `rIdL${ids.size + 1}`; ids.set(href, id); rels.push(`<Relationship Id="${id}" Type="${REL_NS}/hyperlink" Target="${escapeXml(href)}" TargetMode="External"/>`) }
    out.push(`<hyperlink ref="${ref}" r:id="${id}"/>`)
  }
  if (more) findings.push({ code: 'link-dropped', sheet, message: t('“{sheet}” has more links than Excel takes on a sheet ({n} more). Those addresses are text in the export.', { sheet, n: more }) })
  return { xml: out.length ? `<hyperlinks>${out.join('')}</hyperlinks>` : '', rels }
}

/** Would Excel take this code? One that it does not know makes it call the whole file damaged, so what is not surely good does not go out
 *  as it is. `clock`: years to seconds, and no digits. */
function excelTakes(code: string, clock = false): boolean {
  if (code.length > 255) return false
  const sections = code.replace(/"[^"]*"|\\.|[_*]./g, ' ').split(';')
  return sections.length <= 4 && sections.every((x, i) => {
    let marks = 0
    const s = x.replace(/\[(?:\$[^[\]]*|black|white|red|green|blue|yellow|magenta|cyan|color(?:[1-9]|[1-4]\d|5[0-6])|(?:<=|>=|<>|<|>|=)-?\d+(?:\.\d+)?)\]/gi, (m) => { if (m[1] !== '$') marks++; return '' })
    if (marks > 2) return false
    if (clock) return /^[ -]*(?:\[(?:h+|m+|s+)\])?(?:y{2}|y{4}|m{1,5}|d{1,4}|h{1,2}|s{1,2}(?:\.0{1,3})?|AM\/PM|A\/P|[ :.,\-/()])*$/i.test(s) || (i > 0 && /^ *@? *$/.test(s))
    // (letters beside General, @ and the E of a power are words, and need quotes)
    return /^[ $€£¥\-+():!^&'~{}<>=,%/#0-9?.]*$/.test(s.replace(/General|@/i, '').replace(/([#0?])E[+-](?=[#0?])/, '$1')) && (s.match(/\./g) ?? []).length <= 1 && (s.match(/\//g) ?? []).length <= 1 && !(/General|@/i.test(s) && /[#0?]/.test(s))
  })
}
/** a number shown as hours, minutes and seconds; `0 h` is none */
const isClock = (fmt: string): boolean => classifyFormat(fmt) === 'time' && excelTakes(fmt, true)

/**
 * A spreadsheet's number format as an Excel code. dash's short spelling is Excel's own, except for the words around the digits,
 * which dash reads as they are and Excel takes only in quotes: `£#,##0.00` goes out as `"£"#,##0.00`, `0 h` as `0" h"`. What that would
 * show differently is a whole code, and goes out as it is if Excel surely takes it; or else as the nearest that shows the same number,
 * never as a date.
 */
const sent = new Map<string, string>()
function excelPattern(fmt: unknown): string {
  if (typeof fmt !== 'string' || !fmt) return ''
  if (fmt === '@') return fmt
  let is = sent.get(fmt)
  if (is === undefined) { if (sent.size > 4_000) sent.clear(); sent.set(fmt, is = excelCode(fmt)) }
  return is
}
function excelCode(fmt: string): string {
  if (isClock(fmt)) return fmt
  if (isTemporalPattern(fmt) && !/General/i.test(fmt)) return excelTakes(fmt, true) ? fmt : ELAPSED.test(fmt) ? '[h]:mm:ss' : isTimeOnlyPattern(fmt) ? 'hh:mm:ss' : formatHasTime(fmt) ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd'
  const respelled = (f: string): string => {
    const p = readPattern(f)
    if (!p.digits) return ''
    const q = (x: string): string => (!x ? '' : x === '$' ? '$' : x.length > 1 && x.startsWith('"') && x.endsWith('"') && !x.slice(1, -1).includes('"') ? x : `"${x.replace(/["\\]/g, '')}"`)
    return `${q(p.prefix)}${p.group ? '#,##0' : '0'}${p.dp ? `.${'0'.repeat(p.dp)}` : ''}${p.pct ? '%' : ''}${q(p.suffix)}`
  }
  const short = respelled(fmt), same = (code: string): boolean => code !== '' && code.length <= 255 && alike(fmt, code)
  if (same(short)) return short
  if (excelTakes(fmt)) return fmt
  // (bare words in a code of several parts: in quotes)
  const quoted = fmt.replace(/"[^"]*"|\\.|[_*].|\[[^\]]*\]|General|E[+-]|[^\s\d#?.,%/$\-+():;@!^&'~{}<>=€£¥"\\[\]]+/gi, (x) => (/^["\\_*[]|^General$|^E[+-]$/i.test(x) ? x : `"${x}"`))
  if (excelTakes(quoted) && same(quoted)) return quoted
  const plain = respelled(fmt.split(';')[0].replace(/\[[^\]]*\]|[_*]./g, ''))
  return plain.length <= 255 ? plain : ''
}

const TIME_TEXT = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/

/** A spreadsheet cell's value as SpreadsheetML: a date or time TEXT under a
 *  date or time pattern goes out as the serial Excel stores, so Excel sees a
 *  date and not a string that looks like one. */
function gridValueXml(ref: string, style: number, v: unknown, fmt: unknown, strings: Strings): string {
  const clock = typeof fmt === 'string' && isClock(fmt) // (`[h]:mm` and `mm:ss.0` too)
  if (typeof v === 'string' && (clock || isTemporalPattern(fmt))) {
    const tm = TIME_TEXT.exec(v.trim())
    if (tm && (clock || isTimeOnlyPattern(fmt))) {
      const frac = (Number(tm[1]) * 3600 + Number(tm[2]) * 60 + Number(tm[3] ?? 0)) / 86400
      if (frac < 1) return `<c r="${ref}" s="${style}"><v>${frac}</v></c>`
    }
    const serial = isoToSerial(v)
    if (serial !== null) return `<c r="${ref}" s="${style}"><v>${serial}</v></c>`
  }
  return valueCell(ref, style, v, 'number', strings)
}

/**
 * A spreadsheet (`kind: 'canvas'`) as a worksheet: every cell at its own
 * address, formulas as formulas (no shift — a spreadsheet's B9 is Excel's
 * B9), the source an import could not make live (`xlsxF`) with the value it
 * cached, number patterns, appearance, alignment, wrap, column widths, row
 * heights, frozen panes and range validation rules.
 */
/** The rows of groups that are folded: Excel marks the row beside such a group. */
function foldedRows(o: Outline | undefined): Array<[number, number, number]> {
  const st = outlineOf({ rowOutline: o } as CanvasSheet, 'rows'), out: Array<[number, number, number]> = []
  if (st.collapsed.size) for (let k = 1; k <= 7; k++) {
    let run: [number, number] | null = null
    const end = (): void => { if (run && (st.collapsed.has(run[1] + 1) || st.collapsed.has(run[0] - 1))) out.push([run[0], run[1], 1]) }
    for (const [a, b, l] of st.levels) { if (l < k) continue; if (run && run[1] + 1 === a) run[1] = b; else { end(); run = [a, b] } }
    end()
  }
  out.sort((x, y) => x[0] - y[0])
  return out.reduce<typeof out>((l, x) => { const p = l[l.length - 1]; if (p && x[0] <= p[1] + 1) p[1] = Math.max(p[1], x[1]); else l.push(x); return l }, [])
}

/** The filter of a worksheet: its own, or that of the one Excel table on it which came in cell for cell. */
function filterXml(xml: string, tables: readonly string[]): Xml | null {
  const node = (e: { a: Attrs; body: string }): Xml => ({ attr: (n) => attr(e.a, n), all: (n) => [...elements(e.body, n)].map(node) })
  // (after the cells, whose text may say anything, and before the views that people have saved, with filters of their own)
  const own = element(xml.slice(xml.search(/<\/(?:[\w.-]+:)?sheetData\s*>/) + 1).split(/<(?:[\w.-]+:)?customSheetViews[\s>]/)[0], 'autoFilter')
  if (own) return node(own)
  const l = tables.map((x) => element(x, 'autoFilter')).filter((e) => e && element(e.body, 'filterColumn'))
  return l.length === 1 ? node(l[0]!) : null
}

/** `<row outlineLevel hidden collapsed>` and `<col …>` of a worksheet. */
function readOutlines(xml: string): { rowOutline?: Outline; colOutline?: Outline } {
  const num = (a: string, k: string): number => Number(new RegExp(`\\s${k}="(\\d+)"`).exec(` ${a}`)?.[1] ?? 0)
  const yes = (a: string, k: string): boolean => new RegExp(`\\s${k}="(?:1|true)"`).test(` ${a}`)
  const read = (tag: string, at: (a: string) => [number, number]): XlsxOutlineEntry[] => [...xml.matchAll(new RegExp(`<(?:[\\w.-]+:)?${tag}\\s([^<>]*)>`, 'g'))]
    .filter((m) => /outlineLevel|hidden|collapsed/.test(m[1]))
    .map((m) => { const [first, last] = at(m[1]); return { first, last, level: num(m[1], 'outlineLevel'), hidden: yes(m[1], 'hidden'), collapsed: yes(m[1], 'collapsed') } })
  const rows = outlineFromXlsx('rows', read('row', (a) => [num(a, 'r') - 1, num(a, 'r') - 1]))
  const cols = outlineFromXlsx('cols', read('col', (a) => [num(a, 'min') - 1, num(a, 'max') - 1]))
  return { ...(rows ? { rowOutline: rows } : {}), ...(cols ? { colOutline: cols } : {}) }
}

/** Beyond this many rows with a group or hidden, each its own element, a file is all rows. */
const OUTLINE_ROWS = 100_000
/** …of which then only those as far down as the sheet is filled go along. `long`: how many there were. */
function outlineRows(sheet: CanvasSheet): { long: number; kept: XlsxOutlineEntry[] } {
  const all = outlineToXlsx(sheet, 'rows'), count = (l: XlsxOutlineEntry[]): number => l.reduce((n, e) => n + e.last - e.first + 1, 0), long = count(all)
  if (long <= OUTLINE_ROWS) return { long: 0, kept: all }
  let end = -1
  for (const k in sheet.cells ?? {}) end = Math.max(end, parseRef(k)?.row ?? -1)
  const kept = all.filter((e) => e.first <= end + 1).map((e) => ({ ...e, last: Math.min(e.last, end + 1) }))
  return { long, kept: count(kept) <= OUTLINE_ROWS ? kept : [] }
}

function writeGridSheet(
  sheet: CanvasSheet, styles: StyleBook, strings: Strings, findings: XlsxFinding[],
  refs: ExcelRefs,
): { xml: string; table?: string; filter?: string; links?: string[]; notes: CellNote[] } {
  const byRow = new Map<number, Array<{ col: number; cell: CanvasCell }>>()
  let sparklines = 0
  let lastRow = 0
  let lastCol = 0
  const src = typeof sheet.cells === 'object' && sheet.cells ? sheet.cells : {}
  for (const [key, cell] of Object.entries(src)) {
    const pos = parseRef(key)
    if (!pos || pos.row >= SHEET_MAX_ROWS || pos.col >= SHEET_MAX_COLS) continue
    if (!cell || typeof cell !== 'object') continue
    let list = byRow.get(pos.row)
    if (!list) byRow.set(pos.row, (list = []))
    list.push({ col: pos.col, cell })
    if (pos.row > lastRow) lastRow = pos.row
    if (pos.col > lastCol) lastCol = pos.col
  }

  // Row heights the author set, px → points.
  const heights = new Map<number, number>()
  for (const [k, px] of Object.entries(sheet.rows ?? {})) {
    const r = Number(k) - 1
    const h = Number(px)
    if (!Number.isInteger(r) || r < 0 || r >= SHEET_MAX_ROWS || !Number.isFinite(h) || h <= 0) continue
    heights.set(r, Math.round(h * 0.75 * 100) / 100)
    if (!byRow.has(r)) byRow.set(r, [])
  }
  // (…and those that follow from what is in them, which Excel may fit anew)
  const fits = fitted(sheet)

  // Groups and hidden rows are attributes of the row, which has to be there for that.
  const folded = new Map<number, string>()
  for (const e of outlineRows(sheet).kept) for (let r = e.first; r <= e.last && r < SHEET_MAX_ROWS; r++) {
    folded.set(r, outlineAttrs(e))
    if (!byRow.has(r)) byRow.set(r, [])
  }

  const results = refs.results?.get(sheet.id)?.values
  const inNumbers = (v: string, limit = true): number | null => { const m = TIME_TEXT.exec(v.trim()), frac = m ? (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0)) / 86400 : NaN; return m ? (frac < 1 ? frac : null) : isoToSerial(v, limit) }
  const filter = filterToXlsx(sheet, (r, c) => {
    const cell = src[`${colToLetters(c)}${r + 1}`], x = cell?.f !== undefined ? results?.get(cellKey(r, c)) ?? null : cell?.v, v = isErr(x) ? String(x) : x, code = excelPattern(cell?.format)
    // (as `gridValueXml` writes it)
    const n = typeof v === 'string' && isTemporalPattern(cell?.format) ? inNumbers(v, false) : null
    return { v, shown: typeof v === 'number' ? (code && code !== 'General' ? formatCode(v, code)?.text : null) ?? general(v) : canvasShown(cell, v), ...(n === null ? {} : { n }) }
  }, inNumbers, lastRow)
  for (const [a, b] of filter?.hidden ?? []) for (let r = a; r <= b; r++) {
    if (!folded.get(r)?.includes(' hidden=')) folded.set(r, `${folded.get(r) ?? ''} hidden="1"`)
    if (!byRow.has(r)) byRow.set(r, [])
  }
  if (filter?.lost.length) findings.push({ code: 'filter', sheet: sheet.name, message: t('Excel has no such condition as the filter of “{sheet}” on column {columns}. The export hides the same rows, without it.', { sheet: sheet.name, columns: filter.lost.join(', ') }) })

  const out: string[] = []
  for (const r of [...byRow.keys()].sort((a, b) => a - b)) {
    const ht = heights.get(r)
    const cells: string[] = []
    for (const { col, cell } of byRow.get(r)!.sort((a, b) => a.col - b.col)) {
      const ref = `${colToLetters(col)}${r + 1}`
      const code = excelPattern(cell.format)
      const paint: Paint | undefined = paintOf(cell as CellOverride)
      const align = cell.align === 'left' || cell.align === 'center' || cell.align === 'right' ? cell.align : undefined
      const look: Paint | undefined = align || cell.wrap === true || cell.unlocked === true
        ? { ...(paint ?? {}), ...(align ? { align } : {}), ...(cell.wrap === true ? { wrap: true } : {}), ...(cell.unlocked === true ? { open: true } : {}) }
        : paint
      const style = code || look ? styles.at(code, look) : 0
      const given = refs.given.get(sheet.id)?.get(ref)
      if (given) { cells.push(resultXml(ref, style, formulaXml(given.f, ref, undefined), given.v, cell.format)); continue }
      const live = typeof cell.f === 'string' && cell.f ? cell.f : undefined
      const kept = !live && typeof cell.xlsxF === 'string' && cell.xlsxF && xlsxStill(cell)
        ? cell.xlsxF : undefined
      if (live) {
        // Its result goes beside it, for whoever opens the file without working it out;
        // `fullCalcOnLoad` makes everybody else compute it on open.
        const body = toExcelFormula(refs.plain(live.replace(/^=/, ''), sheet.id, r), sheet.name, refs)
        const spark = /\bSPARKLINE\s*\(/i.test(body), res = refs.results?.get(sheet.id), claim = res?.spills.get(cellKey(r, col))
        if (spark) sparklines++
        const block = claim && claim.rows * claim.cols > 1 ? `${ref}:${colToLetters(col + claim.cols - 1)}${r + claim.rows}` : cell.f === cell.xlsxF && typeof cell.xlsxArray === 'string' ? cell.xlsxArray : res?.arrays?.has(cellKey(r, col)) || needsArray(refs.spelled(body)) ? ref : undefined
        cells.push(resultXml(ref, style, formulaXml(body, ref, block), spark ? null : res?.values.get(cellKey(r, col)) ?? null, cell.format))
        continue
      }
      if (kept) {
        const v = cell.v
        const f = formulaXml(kept.replace(/^=/, ''), ref, cell.xlsxArray)
        if (typeof v === 'number' && Number.isFinite(v)) cells.push(`<c r="${ref}" s="${style}">${f}<v>${v}</v></c>`)
        else if (typeof v === 'boolean') cells.push(`<c r="${ref}" s="${style}" t="b">${f}<v>${v ? 1 : 0}</v></c>`)
        else if (typeof v === 'string' && v) cells.push(`<c r="${ref}" s="${style}" t="str">${f}<v>${escapeXml(v)}</v></c>`)
        else cells.push(`<c r="${ref}" s="${style}">${f}</c>`)
        continue
      }
      const x = gridValueXml(ref, style, cell.v, cell.format, strings)
      // A styled blank keeps its box: an empty `<c>` carrying only `s`.
      if (x) cells.push(x)
      else if (style) cells.push(`<c r="${ref}" s="${style}"/>`)
    }
    const rowAttr = (ht !== undefined ? ` ht="${ht}" customHeight="1"` : fits.has(r) ? ` ht="${Math.round(fits.get(r)! * 75) / 100}"` : '') + (folded.get(r) ?? '')
    if (cells.length || rowAttr) out.push(`<row r="${r + 1}"${rowAttr}>${cells.join('')}</row>`)
  }

  // A width, a group and being hidden are said of one column in ONE element.
  const wide = new Map(Object.entries(sheet.cols ?? {}).map(([k, px]) => [lettersToCol(k), Number(px)] as const)
    .filter(([c, px]) => c >= 0 && c < SHEET_MAX_COLS && Number.isFinite(px) && px > 0))
  const colEl = (a: number, b: number, px: number | undefined, more: string): string =>
    `<col min="${a + 1}" max="${b + 1}" width="${px === undefined ? '9.14' : Math.max(1, (px - 5) / 7).toFixed(2)}"${px === undefined ? '' : ' customWidth="1"'}${more}/>`
  const colOut = outlineToXlsx(sheet, 'cols').flatMap((e) => {
    const l: Array<[number, string]> = []
    let at = e.first
    for (const c of [...wide.keys()].filter((c) => c >= e.first && c <= e.last).sort((a, b) => a - b)) {
      if (c > at) l.push([at, colEl(at, c - 1, undefined, outlineAttrs(e))])
      l.push([c, colEl(c, c, wide.get(c), outlineAttrs(e))])
      wide.delete(c)
      at = c + 1
    }
    if (at <= e.last) l.push([at, colEl(at, e.last, undefined, outlineAttrs(e))])
    return l
  })
  for (const [c, px] of wide) colOut.push([c, colEl(c, c, px, '')])
  const widths = colOut.sort((a, b) => a[0] - b[0]).map(([, x]) => x).join('')

  const fz = readFrozenPane(sheet)
  const rowsF = Math.min(fz.rows, SHEET_MAX_ROWS - 1)
  const colsF = Math.min(fz.cols, SHEET_MAX_COLS - 1)
  const pane = rowsF || colsF
    ? `<pane${colsF ? ` xSplit="${colsF}"` : ''}${rowsF ? ` ySplit="${rowsF}"` : ''}` +
      ` topLeftCell="${colToLetters(colsF)}${rowsF + 1}"` +
      ` activePane="${rowsF && colsF ? 'bottomRight' : rowsF ? 'bottomLeft' : 'topRight'}" state="frozen"/>`
    : ''

  const dv = canvasRules(sheet)
    .map((e) => { const at = without(e.ref, refs.marks.get(sheet.id)?.rects ?? [], e.rule.kind === 'formula'); return at ? ruleXml(e.rule, at, sheet.name, e.ref, findings) : '' })
    .filter(Boolean)
  const marks = refs.marks.get(sheet.id)
  const looks = writeCellRules(rulesOf(sheet), (st) => styles.dxf(st), (f) => toXlsxFormula(f))
  if (looks.skipped) findings.push({ code: 'conditional-format', sheet: sheet.name, message: t('Conditional formatting rules on “{sheet}” left out of the file, having no Excel equivalent here ({why}): {n}.', { n: looks.skipped, sheet: sheet.name, why: looks.reasons.join(', ') }) })
  dv.push(...(marks?.dv ?? []))

  if (sparklines) {
    findings.push({
      code: 'formula-not-live', sheet: sheet.name,
      message: t('Cells on “{sheet}” use SPARKLINE, which Excel doesn’t have. The formulas were exported as written, with no value, and Excel shows #NAME? there until they are replaced with its own sparklines (Insert ▸ Sparklines).', { sheet: sheet.name }),
    })
  }
  for (const m of mergesOf(sheet)) { lastRow = Math.max(lastRow, m.r1); lastCol = Math.max(lastCol, m.c1) }
  const print = pageSetupToXl((sheet as unknown as Record<string, unknown>).pageSetup)
  const links = linksXml(Object.entries(sheet.cells).flatMap(([k, c]) => { const href = c?.link === undefined ? null : safeLink(c.link); return href && parseRef(k) ? [[k, href] as const] : [] }), sheet.name, findings)

  return {
    xml: `${DECL}<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">` +
      (print.sheetPr ? `<sheetPr>${print.sheetPr}</sheetPr>` : '') +
      `<dimension ref="A1:${colToLetters(lastCol)}${lastRow + 1}"/>` +
      `<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>` +
      `<sheetFormatPr defaultRowHeight="15"${sheetFormatPrOutline(sheet)}/>` +
      (widths ? `<cols>${widths}</cols>` : '') +
      `<sheetData>${out.join('')}</sheetData>${guardXml(sheet)}${filter?.xml ?? ''}${mergeCellsXml(sheet as { merges?: unknown })}${looks.xml}${marks?.cf ?? ''}` +
      validations(dv) +
      links.xml + print.tail +
      '</worksheet>',
    links: links.rels,
    notes: Object.entries(src).flatMap(([k, c]) => { const at = typeof c?.note === 'string' && c.note ? parseRef(k) : null; return at && at.row < SHEET_MAX_ROWS && at.col < SHEET_MAX_COLS ? [{ row: at.row, col: at.col, text: c.note as string }] : [] }),
    ...(filter ? { filter: filter.ref } : {}),
  }
}

/** A range of the spreadsheet's own rule without the tables on it, whose cells have the rule of their column: Excel has one for a cell.
 *  `pinned`: a rule that is a formula, said for the first cell of its range, which has to stay the first. '' : nothing is left. */
function without(ref: string, rects: readonly Rect[], pinned: boolean): string {
  const r = parseRange(ref)
  if (!r) return ref
  const to = r.to ?? r.from, first: Rect = { r0: Math.min(r.from.row, to.row), c0: Math.min(r.from.col, to.col), r1: Math.max(r.from.row, to.row), c1: Math.max(r.from.col, to.col) }
  let l = [first]
  for (const x of rects) l = l.flatMap((a) => (a.r0 > x.r1 || x.r0 > a.r1 || a.c0 > x.c1 || x.c0 > a.c1 ? [a] : [
    { ...a, r1: x.r0 - 1 }, { r0: Math.max(a.r0, x.r0), r1: Math.min(a.r1, x.r1), c0: a.c0, c1: x.c0 - 1 }, { r0: Math.max(a.r0, x.r0), r1: Math.min(a.r1, x.r1), c0: x.c1 + 1, c1: a.c1 }, { ...a, r0: x.r1 + 1 },
  ].filter((b) => b.r0 <= b.r1 && b.c0 <= b.c1)))
  if (l.length === 1 && l[0] === first) return ref
  if (pinned && l.length && (l[0].r0 !== first.r0 || l[0].c0 !== first.c0)) return ref
  return l.map((b) => { const p = `${colToLetters(b.c0)}${b.r0 + 1}`, q = `${colToLetters(b.c1)}${b.r1 + 1}`; return p === q ? p : `${p}:${q}` }).join(' ')
}

/** a name that Excel reads as a cell: AB12, R1C1 */
const isAddress = (name: string): boolean => parseRef(name) !== null || /^(?:r\d*(?:c\d*)?|c\d*)$/i.test(name)

/** A heading as Excel can have it in the cell and, letter for letter, in the table's part: one kind of line break, no tab, nothing that XML has no sign for. */
const headText = (name: unknown): string => String(name ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[\u0000-\u0009\u000b-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
const headXml = (name: string): string => escapeXml(headText(name)).replace(/\n/g, '_x000a_')

/** dash's totals, by Excel's name and number for them. (`count` counts numbers here.) */
const EXCEL_TOTALS: Readonly<Record<string, readonly [string, number]>> = { sum: ['sum', 109], avg: ['average', 101], count: ['countNums', 102], min: ['min', 105], max: ['max', 104] }
/** 1 March 1900: before it Excel counts days otherwise, and before 1900 not at all */
const FIRST_DAY = 61

type Marks = { cf: string; dv: string[]; priority: number; rects: Rect[] }
type Given = Map<string, Map<string, { f: string; v: unknown }>>

/**
 * The calculated columns of a table whose formulas come to what the table shows in every row WHEN EXCEL WORKS THEM OUT, by their place:
 * worked out here with days and times as the numbers they are in the file (`LEFT(Due,4)` is a year here and 4602 there). Its totals are
 * worked out with them. A formula of a table reads its own row, so the table alone is enough.
 */
function asExcelHas(p: Judged, host: CanvasSheet, mine: ReturnType<typeof flattenPlaced>['formulas'], rows: number): { live: Set<number>; totals: Map<string, unknown> } {
  const { rect } = p, cells: Record<string, CanvasCell> = {}, holds = new Map<number, Holding>(), old = new Set<number>()
  const inFile = (v: unknown, fmt: unknown): unknown => { if (typeof v !== 'string' || !isTemporalPattern(fmt)) return v; const n = numberIn(v); return n === null ? v : n }
  for (let c = rect.c0; c <= rect.c1; c++) {
    const l: Array<{ v: unknown; day: boolean }> = []
    for (let r = rect.r0; r <= rect.r1; r++) {
      const k = `${colToLetters(c)}${r + 1}`, x = host.cells[k]
      if (!x) continue
      const body = r > rect.r0 && r <= rect.r0 + rows, v = body ? inFile(x.v, x.format) : x.v, day = body && isTemporalPattern(x.format)
      if (body) l.push({ v, day })
      if (day && typeof v === 'number' && ((v >= 1 && v < FIRST_DAY) || v < 0)) old.add(c)
      cells[k] = x.f !== undefined ? { f: x.f } : { v: v as CanvasCell['v'] }
    }
    holds.set(c, holdingOf(l))
  }
  const comes = new Map<(typeof mine)[number], string>()
  const may = mine.filter((m) => {
    if (old.has(rect.c0 + m.col)) return false
    const to = comesTo([...m.at.values()][0].f.replace(/^=/, ''), (address) => { const c = parseRef(address)?.col ?? -1; return old.has(c) ? undefined : holds.get(c) })
    if (to) comes.set(m, to)
    return to !== null
  })
  const work = (with_: typeof mine) => recalcWorkbook(workbookSources({ format: 'bento/dash', version: 1, docId: '', title: '', sheets: [{ ...host, id: 'x', cells: { ...cells, ...Object.fromEntries(with_.flatMap((m) => [...m.at].map(([k, y]) => [k, { f: y.f }] as const))) } } as CanvasSheet] } as unknown as DashDoc)).get('x')?.values
  const at = (k: string): string => { const q = parseRef(k)!; return cellKey(q.row, q.col) }
  // (a day with its time is a number of eleven digits before the parts of a second)
  const same = (a: unknown, b: unknown, day: boolean): boolean => (typeof a === 'number' && typeof b === 'number' ? a === b || Math.abs(a - b) <= Math.max(day ? 1e-9 : 0, 1e-12 * Math.max(Math.abs(a), Math.abs(b))) : isErr(a) || isErr(b) ? String(a) === String(b) : a === b)
  // Again without those that come to something else, until all agree: another may read the column.
  let good = may, got = may.length || rect.r1 > rect.r0 + rows ? work(may) : undefined
  for (;;) {
    const l = good.filter((m) => [...m.at].every(([k, y]) => {
      // (the year of an empty cell is an error here and 1900 there)
      if (isErr(y.v) && String(y.v) !== '#DIV/0!') return false
      const v = inFile(got?.get(at(k)), host.cells[k]?.format), want = inFile(y.v, host.cells[k]?.format)
      // (an empty text looks like nothing; nothing itself is 0 in a cell of Excel)
      if (want === null || want === undefined || want === '') return v === ''
      // (a day has to look like one there, and a number like a number)
      const to = comes.get(m)
      if (typeof want !== (to === 'text' ? 'string' : to === 'bool' ? 'boolean' : 'number') && (to !== 'mixed' || (typeof want === 'string' && numberIn(want) !== null))) return false
      return same(v, want, comes.get(m) !== 'text')
    }))
    if (l.length === good.length) break
    good = l
    got = work(good)
  }
  const totals = new Map<string, unknown>()
  for (let c = rect.c0; c <= rect.c1; c++) { const k = `${colToLetters(c)}${rect.r1 + 1}`; if (rect.r1 > rect.r0 + rows && host.cells[k]?.f) totals.set(k, got?.get(at(k)) ?? null) }
  return { live: new Set(good.map((m) => m.col)), totals }
}

/**
 * The tables that sit on spreadsheets, as Excel's own: their cells are written with the spreadsheet (`flattenPlaced`), and this is what
 * makes a table of them. One that Excel would not have stays plain cells, and that is said. A calculated column goes out as its formula
 * where that comes to the same in every row, else as its values. Rules and colours by value go along either way.
 */
function placedParts(flat: ReturnType<typeof flattenPlaced>, nameFor: (wish: string) => string, findings: XlsxFinding[], from: number, styles: StyleBook): { parts: Array<{ on: string; id: number; xml: string }>; given: Given; marks: Map<string, Marks> } {
  const parts: Array<{ on: string; id: number; xml: string }> = [], given: Given = new Map(), marks = new Map<string, Marks>()
  for (const p of flat.placed) {
    const { table, at, rect } = p
    const cols = table.columns, rows = table.rids.reduce((n, [, k]) => n + k, 0), host = flat.doc.sheets.find((s) => s.id === at.on) as CanvasSheet
    const heads = cols.map((c) => headText(c.name)), over = parseRange(String((host.filter as { ref?: unknown } | undefined)?.ref ?? ''))
    heads.forEach((h, i) => { const k = `${colToLetters(rect.c0 + i)}${rect.r0 + 1}`; if (typeof host.cells[k]?.v === 'string' && host.cells[k].v !== h) host.cells[k] = { ...host.cells[k], v: h }; if (host.cells[k]?.note !== undefined) { const { note: _n, ...rest } = host.cells[k]; host.cells[k] = rest } }) // (`flat.doc` is a copy; the note there is ours, on how a column is calculated)
    const why = !rows ? t('it has no rows')
      : !cols.length || heads.some((h) => !h.trim() || h.length > 255) || new Set(heads.map((h) => h.trim().toLowerCase())).size !== heads.length ? t('Excel needs every heading of a table filled in and different')
        : over && over.from.row <= rect.r1 && (over.to ?? over.from).row >= rect.r0 && over.from.col <= rect.c1 && (over.to ?? over.from).col >= rect.c0 ? t('the filter of the spreadsheet reaches into it')
          : rect.r1 >= SHEET_MAX_ROWS || rect.c1 >= SHEET_MAX_COLS ? t('it goes past the last row or column of Excel') : ''
    if (why) findings.push({ code: 'table-flattened', sheet: table.name, message: t('“{sheet}” is a table placed on a spreadsheet. The export writes it there as plain cells: {why}.', { sheet: table.name, why }) })
    const name = why ? '' : nameFor(table.tableName ?? table.name), id = from + parts.length + 1
    const mine = flat.formulas.filter((x) => x.table === table.id), { live, totals } = asExcelHas(p, host, mine, rows)
    const out = given.get(at.on) ?? new Map<string, { f: string; v: unknown }>()
    given.set(at.on, out)
    for (const [k, v] of totals) out.set(k, { f: host.cells[k].f!.replace(/^=/, ''), v })
    // `B3*C3` in row 3 of the table is `Sales[[#This Row],[Qty]]*…`: what Excel fills the next row with. In a name or a heading with a
    // sign that these brackets have a use for, or with letters that not every reader of them knows, it stays B3*C3, and is not filled.
    const words = !why && /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name), plain = (h: string): boolean => h === h.trim() && !/['[\]#@\n]|_x[0-9a-f]{4}_/i.test(h), column = new Map<number, string>()
    for (const x of mine) if (live.has(x.col)) {
      const [k0, first] = [...x.at][0], row = parseRef(k0)!.row
      let ok = words
      const said = mapRefs(first.f.replace(/^=/, ''), (u) => { const h = heads[u.from.col - rect.c0]; if (u.sheet || u.to || u.from.row !== row || h === undefined || !plain(h)) { ok = false; return u.text } return `${name}[[#This Row],[${h}]]` })
      if (toXlsxFormula(said).length > LONGEST_FORMULA) ok = false // (the cells by their addresses are shorter)
      if (ok) column.set(x.col, said)
      for (const [k] of x.at) if (!host.cells[k]) host.cells[k] = {} // (one that shows nothing has its formula all the same)
      for (const [k, y] of x.at) out.set(k, { f: ok ? said : y.f.replace(/^=/, ''), v: y.v })
    }
    // A total as Excel makes it follows a filter set there, and its cell offers the others. It leaves out rows that are hidden by hand,
    // too, which are in the total here: then, and where a heading cannot be named, it stays the sum of the cells.
    const kinds = new Map<number, string>(), away = (a: number, b: number): boolean => a <= rect.r0 + rows && b > rect.r0, shown = !outlineRows(host).kept.some((e) => e.hidden && away(e.first, e.last)) && !filteredOut(host).some(([a, b]) => away(a, b))
    if (words && shown) for (const [i, c] of cols.entries()) {
      const k = `${colToLetters(rect.c0 + i)}${rect.r1 + 1}`, x = EXCEL_TOTALS[String(table.totals?.[c.id])], was = out.get(k)
      if (x && was && totals.has(k) && plain(heads[i])) { kinds.set(i, x[0]); out.set(k, { f: `SUBTOTAL(${x[1]},${name}[${heads[i]}])`, v: was.v }) }
    }
    for (const [i, c] of cols.entries()) if (typeof c.formula === 'string' && c.formula.trim() && !live.has(i)) {
      findings.push({ code: 'formula-column', sheet: table.name, column: c.name, message: t('“{column}” of “{sheet}” goes out with its values, not its formula ({formula}): in Excel it could come to something else in some row.', { column: c.name, sheet: table.name, formula: c.formula }) })
    }
    const single = Object.entries(table.cells ?? {}).filter(([k, c]) => typeof c?.f === 'string' && !cols.find((x) => k.startsWith(`${x.id}:`))?.formula).length
    if (single) findings.push({ code: 'formula-column', sheet: table.name, message: t('Formulas in single cells of “{sheet}” go out as the values they have now: {n}.', { sheet: table.name, n: single }) })
    // Rules and colours, where the table sits
    const m = marks.get(at.on) ?? { cf: '', dv: [], priority: writeCellRules(rulesOf(host), () => 0, (f) => f).count, rects: [] }
    marks.set(at.on, m)
    m.rects.push(rect)
    m.dv.push(...writeValidations(cols, rows, table.name, findings, function* (c) { const i = cols.indexOf(c); for (let r = 1; r <= rows; r++) yield host.cells[`${colToLetters(rect.c0 + i)}${rect.r0 + r + 1}`]?.v }, { r: rect.r0, c: rect.c0 }))
    const cf = writeCondFmt((table as { condfmt?: unknown }).condfmt, cols, rows, (st) => styles.dxf(st), isoToSerial, { r: rect.r0, c: rect.c0, priority: m.priority })
    m.cf += cf.xml
    m.priority += cf.xml.split('<cfRule').length - 1
    if (cf.skipped) findings.push({ code: 'conditional-format', sheet: table.name, message: t('Conditional formatting rules on “{sheet}” left out of the file, having no Excel equivalent here ({why}): {n}.', { n: cf.skipped, sheet: table.name, why: cf.reasons.join(', ') }) })
    if (why) continue
    const box = (last: number): string => `${colToLetters(rect.c0)}${rect.r0 + 1}:${colToLetters(rect.c1)}${last + 1}`, total = rect.r1 > rect.r0 + rows
    parts.push({ on: at.on, id, xml: `${DECL}<table xmlns="${MAIN_NS}" id="${id}" name="${escapeXml(name)}" displayName="${escapeXml(name)}" ref="${box(rect.r1)}" headerRowCount="1"${total ? ' totalsRowCount="1"' : ' totalsRowShown="0"'}>` +
      `<autoFilter ref="${box(rect.r0 + rows)}"/><tableColumns count="${cols.length}">` +
      heads.map((h, i) => {
        const f = column.get(i), kind = kinds.get(i), sum = total && !kind ? host.cells[`${colToLetters(rect.c0 + i)}${rect.r1 + 1}`]?.f : undefined
        return `<tableColumn id="${i + 1}" name="${headXml(h)}"${kind ? ` totalsRowFunction="${kind}"` : sum ? ' totalsRowFunction="custom"' : ''}` + (f || sum ? `>${f ? `<calculatedColumnFormula>${escapeXml(toXlsxFormula(f))}</calculatedColumnFormula>` : ''}${sum ? `<totalsRowFormula>${escapeXml(toXlsxFormula(sum.replace(/^=/, '')))}</totalsRowFormula>` : ''}</tableColumn>` : '/>')
      }).join('') + '</tableColumns><tableStyleInfo name="TableStyleMedium2" showRowStripes="1"/></table>' })
  }
  return { parts, given, marks }
}

const TOTALS_XLSX: Record<string, string> = {
  sum: 'sum', avg: 'average', count: 'count', min: 'min', max: 'max',
}

/**
 * The `<table>` part — one `ListObject` over the whole sheet, header and
 * totals row included.
 *
 * EXCEL IS UNFORGIVING HERE and its complaint is the repair dialog, so the two
 * rules that are actually enforced are checked rather than assumed: every
 * `tableColumn name` must match its header cell EXACTLY, and the names must be
 * non-empty and unique. dash column NAMES are display strings and carry no
 * such promise (two columns may legitimately read "Value"), so a sheet that
 * would break the rule gets no table part at all — the totals row still goes
 * out as SUM() formulas, which is what shipped before this, and the finding
 * says the property did not travel.
 */
function tablePart(
  sheet: TableSheet, cols: readonly Column[], rows: number,
  index: number, findings: XlsxFinding[], totals: boolean, id: string,
): string | undefined {
  const names = cols.map((c) => headText(c.name).trim())
  const unique = new Set(names.map((n) => n.toLowerCase()))
  if (names.some((n) => !n) || unique.size !== names.length) {
    findings.push({
      code: 'totals-row', sheet: sheet.name,
      message: t('The totals row of “{sheet}” was written as SUM() formulas instead of an Excel table, because Excel needs every column heading filled in and different. The numbers are the same; importing the file again will read the totals as an ordinary row.', { sheet: sheet.name }),
    })
    return undefined
  }
  const columns = cols.map((c, i) => {
    const spec = sheet.totals?.[c.id]
    const fn = typeof spec === 'string' ? TOTALS_XLSX[spec] : undefined
    return `<tableColumn id="${i + 1}" name="${headXml(c.name)}"` +
      (totals && i === 0 && !fn ? ' totalsRowLabel="Total"' : '') +
      (fn ? ` totalsRowFunction="${fn}"` : '') + '/>'
  }).join('')
  const right = colToLetters(Math.max(0, cols.length - 1))
  return `${DECL}<table xmlns="${MAIN_NS}" id="${index + 1}" name="${id}" displayName="${id}"` +
    ` ref="A1:${right}${rows + (totals ? 2 : 1)}" headerRowCount="1"${totals ? ' totalsRowCount="1"' : ' totalsRowShown="0"'}>` +
    `<autoFilter ref="A1:${right}${rows + 1}"/>` +
    `<tableColumns count="${cols.length}">${columns}</tableColumns>` +
    `<tableStyleInfo name="TableStyleMedium2" showRowStripes="1"/></table>`
}

/**
 * `<dataValidations>` for every column carrying a rule.
 *
 * The sqref is the column's DATA range — row 2 to row n+1, because dash's row
 * 0 is Excel's row 2 — never the header and never the totals row. Putting the
 * header inside the range is what makes Excel circle a heading as invalid data
 * the first time somebody runs the command.
 *
 * `kind:'formula'` goes out as `type="custom"` with the expression this build
 * never evaluated, verbatim: the `xlsxF` bargain, one level up. Whatever Excel
 * meant by it, Excel gets back.
 *
 * The one rule that CANNOT go out is a list too long for Excel's 255-character
 * `formula1`. Truncating it would export a rule that permits a subset of what
 * the author allowed — a stricter rule than anyone wrote, which would start
 * refusing real values on the other side. So it is dropped and named.
 */
function writeValidations(
  cols: readonly Column[], rows: number, sheetName: string, findings: XlsxFinding[], valuesOf: (c: Column) => Iterable<unknown>, from?: { r: number; c: number },
): string[] {
  if (!rows) return []
  const out: string[] = []
  cols.forEach((col, i) => {
    const rule = columnRule(col), L = colToLetters((from?.c ?? 0) + i), sqref = `${L}${(from?.r ?? 0) + 2}:${L}${(from?.r ?? 0) + rows + 1}`
    if (!rule) {
      // A category offers its words, in Excel from a list; it refuses none, here or there. (What Excel cannot hold in one goes without.)
      if (col.type !== 'enum' || col.kind || col.formula) return
      const words = new Set<string>((Array.isArray(col.options) ? col.options : []).filter((o) => typeof o === 'string' && o.trim() !== '').map((o) => o.trim()))
      for (const v of valuesOf(col)) { if (typeof v === 'string' && v.trim()) words.add(v.trim()); if (words.size > 100) return }
      const body = [...words].join(',').replace(/"/g, '""')
      if (words.size && body.length <= 253 && ![...words].some((w) => w.includes(','))) out.push(`<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="${sqref}"><formula1>"${escapeXml(body)}"</formula1></dataValidation>`)
      return
    }
    // (its formula is said in the addresses of the file it came from)
    if (from && rule.kind === 'formula') { findings.push({ code: 'data-validation', sheet: sheetName, column: col.name, message: t('“{column}” of “{sheet}” is checked by a formula. That rule is not in the export, because the table sits on a spreadsheet.', { column: col.name, sheet: sheetName }) }); return }
    const x = ruleXml(rule, sqref, sheetName, col.name, findings)
    if (x) out.push(x)
  })
  return out
}
const validations = (l: readonly string[]): string => (l.length ? `<dataValidations count="${l.length}">${l.join('')}</dataValidations>` : '')

/**
 * One dash rule as one `<dataValidation>` over `sqref`, or '' when Excel has
 * no spelling for it (the finding says so). Shared by the dataset writer,
 * where a rule covers a column, and the spreadsheet writer, where it covers
 * the A1 range it was set on; `column` is what a finding calls it.
 */
function ruleXml(
  rule: DataRule, sqref: string, sheetName: string, column: string, findings: XlsxFinding[],
): string {
  // (`showErrorMessage`: without it Excel checks nothing, whatever the style says)
  const common = ` allowBlank="${rule.blank === false ? 0 : 1}" showErrorMessage="1"` +
    ` errorStyle="${rule.on === 'reject' ? 'stop' : 'warning'}"` +
    // (Excel's own limits; a longer one makes it call the file damaged)
    ` error="${escapeXml(cutTo(rule.message ?? describeRule(rule), 225))}"` +
    ` errorTitle="${escapeXml(cutTo(sheetName, 31))}"`
  if (rule.kind === 'list') {
    const body = (rule.list ?? []).join(',').replace(/"/g, '""')
    // Excel's own limit, and it counts the quotes.
    if (body.length + 2 > 255) {
      findings.push({
        code: 'data-validation', sheet: sheetName, column,
        message: t('“{column}” has a list rule of {n} values — longer than the 255 characters Excel allows — so it was not exported rather than cut short.', { column, n: (rule.list ?? []).length }),
      })
      return ''
    }
    // `showDropDown` is the INVERSION noted on the import side: 1 HIDES it.
    return (`<dataValidation type="list" sqref="${sqref}"${rule.noDropdown ? ' showDropDown="1"' : ''}${common}>` +
      `<formula1>"${escapeXml(body)}"</formula1></dataValidation>`)
  }
  if (rule.kind === 'formula') {
    if (!rule.formula) return ''
    return (`<dataValidation type="custom" sqref="${sqref}"${common}>` +
      `<formula1>${escapeXml(rule.formula.replace(/^=/, ''))}</formula1></dataValidation>`)
  }
  const type = rule.kind === 'number' ? (rule.whole === true ? 'whole' : 'decimal')
    : rule.kind === 'date' ? 'date'
      : rule.kind === 'textLength' ? 'textLength' : null
  if (!type) return ''
  const bound = (b: number | string | undefined): string | null => {
    if (b === undefined) return null
    if (rule.kind === 'date') {
      const serial = typeof b === 'number' ? b : isoToSerial(String(b), true)
      return serial === null ? null : String(serial)
    }
    const n = Number(b)
    return Number.isFinite(n) ? String(n) : null
  }
  // ("a whole number" is said by limits that every number is within)
  const free = rule.kind === 'number' && rule.whole === true && rule.min === undefined && rule.max === undefined
  const lo = free ? '-999999999999999' : bound(rule.min)
  const hi = free ? '999999999999999' : bound(rule.max)
  // An UNBOUNDED rule ("must be a number", no min or max) has no Excel
  // spelling at all — every `decimal` validation carries an operator and at
  // least one formula. It is dropped rather than invented, because inventing
  // a bound is inventing a refusal.
  if (lo === null && hi === null) {
    findings.push({
      code: 'data-validation', sheet: sheetName, column,
      message: rule.kind === 'date'
        ? t('“{column}” must be a date, with no lower or upper limit. Excel’s data validation always needs a limit, so this rule was not exported.', { column })
        : rule.kind === 'number'
          ? t('“{column}” must be a number, with no lower or upper limit. Excel’s data validation always needs a limit, so this rule was not exported.', { column })
          : t('“{column}” has a text-length rule with no lower or upper limit. Excel’s data validation always needs a limit, so this rule was not exported.', { column }),
    })
    return ''
  }
  const op = lo !== null && hi !== null ? 'between'
    : lo !== null ? 'greaterThanOrEqual' : 'lessThanOrEqual'
  const f1 = lo !== null ? lo : hi!
  return (`<dataValidation type="${type}" operator="${op}" sqref="${sqref}"${common}>` +
    `<formula1>${f1}</formula1>${op === 'between' ? `<formula2>${hi}</formula2>` : ''}</dataValidation>`)
}

/**
 * The `<v>` to sit beside an `<f>`, for NUMERIC results only.
 *
 * A text or boolean result would need its own `t` attribute on the enclosing
 * `<c>`, which is written before we know the value; and a formula whose result
 * is text is rare enough that carrying no cached value (and letting
 * `fullCalcOnLoad` fill it in) costs nothing. Numbers are the case that matters,
 * because they are what a re-import types the column from.
 */
function cachedValue(v: unknown, type: ColumnType): string {
  if (type === 'date') {
    const s = typeof v === 'number' ? v : isoToSerial(String(v))
    return s === null ? '' : `<v>${s}</v>`
  }
  const n = typeof v === 'number' ? v : NaN
  return Number.isFinite(n) ? `<v>${n}</v>` : ''
}

/** One value cell, or '' for a blank (a blank cell is simply absent in xlsx —
 *  writing `<c r="B7"/>` for every empty cell doubles a sparse sheet). */
function valueCell(
  ref: string, style: number, v: unknown, type: ColumnType, strings: Strings,
): string {
  if (v === null || v === undefined || v === '') return ''
  if (typeof v === 'boolean') return `<c r="${ref}" s="${style}" t="b"><v>${v ? 1 : 0}</v></c>`
  if (type === 'date') {
    const serial = typeof v === 'number' ? v : isoToSerial(String(v))
    // A date column with something in it that is not a date keeps the text
    // rather than becoming a wrong day.
    if (serial === null) return `<c r="${ref}" s="${style}" t="s"><v>${strings.id(String(v))}</v></c>`
    return `<c r="${ref}" s="${style}"><v>${serial}</v></c>`
  }
  if (typeof v === 'number') {
    // NaN and Infinity have no XSD double spelling; Excel calls the file
    // corrupt rather than showing an error, so they go out as error cells.
    if (!Number.isFinite(v)) return `<c r="${ref}" s="${style}" t="e"><v>#NUM!</v></c>`
    return `<c r="${ref}" s="${style}"><v>${v}</v></c>`
  }
  const s = String(v)
  // A dash cell can hold a formula ERROR value; it round-trips as an error cell
  // rather than as the literal text "#DIV/0!".
  if (/^#(DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|NULL!|CYCLE!)$/.test(s)) {
    return `<c r="${ref}" s="${style}" t="e"><v>${escapeXml(s === '#CYCLE!' ? '#REF!' : s)}</v></c>`
  }
  return `<c r="${ref}" s="${style}" t="s"><v>${strings.id(s)}</v></c>`
}

/** A filename for the download. `.xlsx`, never `.xls` — the extension is what
 *  every consumer sniffs first. */
export const xlsxFileName = (title: string): string =>
  `${(title || 'Workbook').replace(/[/\\:*?"<>|]/g, '-').slice(0, 80)}.xlsx`

// --- merged cells (merge.ts) --------------------------------------------------
//
// THE CODEC, BOTH WAYS, FOR THE SPREADSHEET KIND. `<mergeCells>` is a list of
// A1 rectangles after `<sheetData>` (ECMA-376 Part 1 §18.3.1.55); dash's
// `CanvasSheet.merges` is the same list, 0-based. `readGridSheet` and
// `writeGridSheet` call these two; a worksheet that lands as a DATASET has no
// merges, so there one is read only to find the header (`titleRowAbove`) and
// reported as `merged-cells`.

/**
 * `<mergeCell ref>` values → merges. Validated as every file read is
 * (merge.ts `mergesOf`): an unreadable ref, a one-cell "merge" and an overlap
 * (the earlier entry wins, as Excel's own repair keeps it) are left out.
 */
export function mergesFromXlsx(refs: readonly string[]): Merge[] {
  const list = refs.map((r) => parseMergeRef(r)).filter((m): m is Merge => m !== null)
  return mergesOf({ merges: list })
}

/**
 * A sheet's merges as the `<mergeCells>` element — empty when it has none, as
 * Excel writes it (an empty `<mergeCells count="0"/>` is a file it repairs).
 * Its place in `<worksheet>` is after `<sheetData>`/`<autoFilter>` and BEFORE
 * `<conditionalFormatting>`/`<dataValidations>`: the schema is a sequence and
 * Excel refuses a part whose children are out of order.
 */
export function mergeCellsXml(sheet: { merges?: unknown }): string {
  const ms = mergesOf(sheet)
  if (!ms.length) return ''
  return `<mergeCells count="${ms.length}">${ms.map((m) => `<mergeCell ref="${escapeXml(mergeRef(m))}"/>`).join('')}</mergeCells>`
}

export const _internals = {
  attrs, attr, elements, element, planColumn, decideHeader, readStyles,
  readSharedStrings, readSheetCells, resolvePart, safeSheetName, valueCell,
  clock, lettersToCol,
}
