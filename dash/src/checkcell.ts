// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// CHECKBOXES AND DROPDOWN CHIPS IN CELLS — Google Sheets' Insert ▸ Checkbox
// and its dropdown chips, Excel 365's in-cell checkboxes.
//
// ═══ A CHECKBOX IS A BOOLEAN WITH A FACE ════════════════════════════════════
//
// The value of a checkbox cell is TRUE or FALSE — the same `v: true` typing
// TRUE into the cell already stores — so every formula sees a boolean and
// `=COUNTIF(A:A,TRUE)` counts the ticks, exactly as in Excel and Sheets. The
// checkbox itself is ONE additive cell field, `check: true`:
//
//   * it is a property of the CELL, not a validation range, because Excel 365
//     stores it per cell (a cell format) and because a range rule would need a
//     second "which cells" answer to stay in step with the values it covers;
//   * an older build reads the cell as a plain boolean (it shows ✓ or blank,
//     its own spelling of TRUE/FALSE) and KEEPS `check` — every cell writer
//     spreads the rest of the cell (cellprops.ts `coerceInput`, the paste and
//     fill paths), and `CanvasCell` carries an open index signature;
//   * under collaboration it rides the cell's CONTENT register (crdt.ts: any
//     field outside `CV_PRES` is content), together with `v`. That is the right
//     half: inserting a checkbox writes FALSE and `check` as one decision, and
//     a concurrent toggle and remove resolve last-writer-wins on the pair
//     instead of leaving a tick on a cell that is no longer a checkbox.
//
// A cell holding something that is NOT a boolean (text typed over a checkbox,
// a number) keeps its value and is drawn as that value: deleting what
// somebody typed to make the picture consistent would be data loss. Excel
// draws such a cell as its value too. A blank checkbox cell (Delete clears
// the value and keeps the format, Excel's rule) draws unticked.
//
// A FORMULA cell with `check` draws its computed boolean read-only: a click
// cannot toggle a value the formula owns, and overwriting the formula with a
// constant would delete the model under the tick.
//
// ═══ DROPDOWN CHIPS ═════════════════════════════════════════════════════════
//
// A cell under a `list` validation rule draws its value as a coloured chip.
// The colour is the option's INDEX into a fixed eight-swatch palette held in
// CSS (`.dv-chip[data-dv-c]`), never a colour read out of the document: a
// file is untrusted, and nothing here needs it to say a colour. A value that
// is not in the list draws as plain text, carrying the invalid mark it always
// did — a chip would claim a membership the value does not have.

import { t } from './i18n.ts'
import type { CanvasCell, CanvasSheet, DataRule } from './model.ts'

/** The most cells one Insert ▸ Checkbox will write. A whole-column selection
 *  is a million cells; writing a million `{check:true}` objects is a document
 *  nobody can open. The insert is clipped to the used range first, and then
 *  to this. */
export const CHECK_CAP = 10_000

/** How many chip colours there are. The palette lives in datavalid.css. */
export const CHIP_COLOURS = 8

/** Is this stored cell a checkbox? Strict `=== true`: a document is untrusted
 *  and `check: "yes"` is not a field this build wrote. */
export const isCheckCell = (cell: CanvasCell | null | undefined): boolean =>
  !!cell && cell.check === true

/**
 * What a checkbox cell DRAWS for a value: `true`/`false` for a tick or an
 * empty box, `null` when the value is something else and must be drawn as
 * itself.
 */
export function checkState(v: unknown): boolean | null {
  if (v === true) return true
  if (v === false || v === null || v === undefined || v === '') return false
  return null
}

/**
 * The checkbox markup. `role="checkbox"` and `aria-checked`, so a screen
 * reader announces it as what it is; `aria-readonly` on a formula cell or a
 * read-only document, so it does not invite a press that will do nothing.
 * Nothing interpolated here comes from the document.
 */
export function checkHtml(on: boolean, readOnly: boolean): string {
  return `<span class="dg-check${on ? ' dg-check-on' : ''}" role="checkbox" ` +
    `aria-checked="${on}" aria-label="${t('Checkbox').replace(/[&<"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&quot;'))}"` +
    `${readOnly ? ' aria-readonly="true"' : ''} data-check="1"></span>`
}

/**
 * The value a checkbox cell keeps when an edit leaves it blank: FALSE. Every
 * canvas write runs through this, so Delete on a ticked box unticks it (as
 * Google Sheets does) instead of leaving a drawn empty box whose value is
 * blank and which `=COUNTIF(range,FALSE)` therefore does not count. A formula
 * cell, a non-checkbox and a cell holding a value are returned unchanged.
 */
export function settleCheck(cell: CanvasCell | null): CanvasCell | null {
  if (!cell || !isCheckCell(cell) || cell.f !== undefined) return cell
  if (cell.v !== undefined && cell.v !== null && cell.v !== '') return cell
  return { ...cell, v: false }
}

/**
 * Turn cells into checkboxes, or back. `on` is what the caller wants; when it
 * is `undefined` the command TOGGLES: if every cell named is already a
 * checkbox they all stop being one, otherwise they all become one — the
 * Sheets menu item, pressed twice.
 *
 * Becoming a checkbox: a BLANK cell gets `v: false` (Sheets' rule, so
 * `=COUNTIF(A:A,FALSE)` counts the empty boxes), a boolean keeps its value,
 * and anything else keeps its value too. Ceasing: `check` is removed and the
 * value stays — TRUE/FALSE are perfectly good values without a box around
 * them, and removing a format must never remove data.
 *
 * Returns the cells to write, or `{}` when nothing changes.
 */
export function checkboxCells(
  sheet: Pick<CanvasSheet, 'cells'>, keys: readonly string[], on?: boolean,
): Record<string, CanvasCell | null> {
  const want = on ?? !keys.every((k) => isCheckCell(sheet.cells[k]))
  const out: Record<string, CanvasCell | null> = {}
  for (const k of keys.slice(0, CHECK_CAP)) {
    const had = sheet.cells[k]
    if (want) {
      if (isCheckCell(had)) continue
      const blank = had?.f === undefined && (had?.v === undefined || had.v === null || had.v === '')
      const next: CanvasCell = { ...(had ?? {}), check: true }
      if (blank) next.v = false
      out[k] = next
    } else {
      if (!had || !('check' in had)) continue
      const { check: _c, ...rest } = had
      out[k] = Object.keys(rest).length ? rest : null
    }
  }
  return out
}

/**
 * Space and click: toggle the checkbox cells among `keys`. If every one is
 * ticked they are all unticked, otherwise they are all ticked — Sheets' and
 * Excel's rule for a mixed selection. Formula cells and cells that are not
 * checkboxes are left alone. `{}` when there is nothing to toggle.
 */
export function toggleCells(
  sheet: Pick<CanvasSheet, 'cells'>, keys: readonly string[],
): Record<string, CanvasCell | null> {
  const boxes = keys.filter((k) => {
    const c = sheet.cells[k]
    return isCheckCell(c) && c!.f === undefined && checkState(c!.v) !== null
  })
  if (!boxes.length) return {}
  const next = !boxes.every((k) => sheet.cells[k]!.v === true)
  const out: Record<string, CanvasCell | null> = {}
  for (const k of boxes) out[k] = { ...sheet.cells[k]!, v: next }
  return out
}

/**
 * The chip colour for a value under a list rule: the option's index into the
 * fixed palette, or `null` when the value is blank or not in the list.
 * Matched the way `violationOf` matches a list — trimmed, case-folded — so a
 * value that passes the rule is a value that gets a chip.
 */
export function chipIndex(rule: DataRule | null, v: unknown): number | null {
  if (!rule || rule.kind !== 'list' || v === null || v === undefined) return null
  const key = String(v).trim().toLowerCase()
  if (key === '') return null
  const i = (rule.list ?? []).findIndex((o) => o.trim().toLowerCase() === key)
  return i < 0 ? null : i % CHIP_COLOURS
}

/** The chip markup around an ALREADY-ESCAPED shown value. */
export const chipHtml = (shownEscaped: string, idx: number): string =>
  `<span class="dv-chip" data-dv-c="${idx}">${shownEscaped}</span>`
