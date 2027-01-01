// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * EXCEL'S MUSCLE MEMORY, as pure decisions.
 *
 * Every function here answers one question a keystroke or a gesture asks —
 * "which range does Alt+= sum?", "how far does a double-click on the fill
 * handle go?", "what follows Mon?" — from a PROBE of the sheet, never from the
 * sheet itself. The grid owns the cells and the writes; this module owns the
 * rule, so `scripts/test-dash-excelkeys.ts` can pin each rule to the case Excel
 * gives without a browser, and both sheet kinds (a spreadsheet's A1 cells, a
 * dataset's columns read through a sort) ask the same question the same way.
 *
 * Nothing here reads document content into markup: it returns positions,
 * strings to put through the ordinary typing path, and functions of an index.
 */

export interface Box { top: number; left: number; bottom: number; right: number }

/** What a probe can say about one cell, for AutoSum. */
export type Probe = (row: number, col: number) => 'number' | 'blank' | 'other'

/**
 * ALT+= — which range AutoSum proposes for the cell at (row, col), or null for
 * an empty `=SUM()`.
 *
 * Excel's order, which is the whole of the rule:
 *   1. the cell ABOVE holds a number → the contiguous run of numbers above;
 *   2. else the cell to the LEFT holds a number → the run to the left;
 *   3. else, upward across blanks: the blanks directly above are skipped, and
 *      the run of numbers they lead to is summed TOGETHER with those blanks
 *      (Excel proposes `=SUM(A1:A4)` from A5 when A4 is empty), so a number
 *      typed into the gap later is counted;
 *   4. else the same to the left;
 *   5. else nothing — `=SUM()`, caret between the brackets.
 *
 * A run stops at anything that is not a number: a header, a label, a blank. So
 * `Amount / 1 / 2 / 3` sums the three numbers, never the header.
 */
export function autoSumRange(probe: Probe, row: number, col: number): Box | null {
  const up = (from: number): number => {
    let top = from
    while (top - 1 >= 0 && probe(top - 1, col) === 'number') top--
    return top
  }
  const left = (from: number): number => {
    let l = from
    while (l - 1 >= 0 && probe(row, l - 1) === 'number') l--
    return l
  }
  if (row > 0 && probe(row - 1, col) === 'number') {
    return { top: up(row - 1), left: col, bottom: row - 1, right: col }
  }
  if (col > 0 && probe(row, col - 1) === 'number') {
    return { top: row, left: left(col - 1), bottom: row, right: col - 1 }
  }
  for (let r = row - 1; r >= 0; r--) {
    const p = probe(r, col)
    if (p === 'blank') continue
    if (p === 'number') return { top: up(r), left: col, bottom: row - 1, right: col }
    break
  }
  for (let c = col - 1; c >= 0; c--) {
    const p = probe(row, c)
    if (p === 'blank') continue
    if (p === 'number') {
      let l = c
      while (l - 1 >= 0 && probe(row, l - 1) === 'number') l--
      return { top: row, left: l, bottom: row, right: col - 1 }
    }
    break
  }
  return null
}

/**
 * DOUBLE-CLICK ON THE FILL HANDLE — the last row the fill reaches, or null when
 * there is nothing to follow.
 *
 * Excel fills down as far as the NEIGHBOURING column's data goes: the column to
 * the left, or, where that is empty beside the selection, the column to the
 * right. `filled` answers for any cell; `rows` is the sheet's row count.
 *
 * It stops early, before any row where a FILL column already holds something:
 * a double-click is a guess about how far to go, and a guess must not
 * overwrite somebody's data below a gap it could not see.
 */
export function fillHandleReach(
  filled: (row: number, col: number) => boolean, b: Box, rows: number, cols: number,
): number | null {
  const beside = (c: number): boolean => c >= 0 && c < cols &&
    (filled(b.bottom, c) || (b.bottom + 1 < rows && filled(b.bottom + 1, c)))
  const n = beside(b.left - 1) ? b.left - 1 : beside(b.right + 1) ? b.right + 1 : -1
  if (n < 0) return null
  const occupied = (r: number): boolean => {
    for (let c = b.left; c <= b.right; c++) if (filled(r, c)) return true
    return false
  }
  let end = b.bottom
  while (end + 1 < rows && filled(end + 1, n) && !occupied(end + 1)) end++
  return end > b.bottom ? end : null
}

// --- named series --------------------------------------------------------------

/**
 * Excel's four built-in custom lists. English, as Excel's own are in an
 * English install; a localised list is a deferred decision (see pr notes) —
 * guessing a reader's month names from `Intl` would make a fill depend on the
 * machine it ran on, and the same file would fill differently for two people.
 */
const LISTS: readonly (readonly string[])[] = [
  ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
    'October', 'November', 'December'],
]

/** Excel keeps the seed's casing: MON → TUE, mon → tue, Mon → Tue. */
function caseLike(seed: string, word: string): string {
  if (seed === seed.toUpperCase() && seed !== seed.toLowerCase()) return word.toUpperCase()
  if (seed === seed.toLowerCase()) return word.toLowerCase()
  return word
}

const mod = (a: number, n: number): number => ((a % n) + n) % n

/** A cyclic step read out of positions in a list of `n`: every gap the same. */
function cyclicStep(ix: number[], n: number): number | null {
  if (ix.length === 1) return 1
  const d = mod(ix[1] - ix[0], n)
  for (let i = 2; i < ix.length; i++) if (mod(ix[i] - ix[i - 1], n) !== d) return null
  return d === 0 ? null : d
}

const QUARTER = /^(q|qtr|quarter)(\s*)([1-4])$/i

/**
 * Days, months and quarters: the i-th term of the series the seeds start, or
 * null when they are not one. CYCLIC — Sat → Sun, Dec → Jan, Q4 → Q1 — which is
 * exactly what makes these lists and not numbered labels (Item 4 → Item 5).
 */
export function namedSeries(seeds: readonly string[]): ((i: number) => string) | null {
  if (!seeds.length) return null
  for (const list of LISTS) {
    const ix = seeds.map((s) => list.findIndex((w) => w.toLowerCase() === s.trim().toLowerCase()))
    if (ix.some((i) => i < 0)) continue
    const k = cyclicStep(ix, list.length)
    if (k === null) return null
    const last = seeds[seeds.length - 1]
    return (i) => caseLike(last, list[mod(ix[0] + i * k, list.length)])
  }
  const qs = seeds.map((s) => QUARTER.exec(s.trim()))
  if (qs.every((m) => m !== null)) {
    const ms = qs as RegExpExecArray[]
    const head = ms[0][1] + ms[0][2]
    if (ms.some((m) => (m[1] + m[2]).toLowerCase() !== head.toLowerCase())) return null
    const ix = ms.map((m) => Number(m[3]) - 1)
    const k = cyclicStep(ix, 4)
    if (k === null) return null
    return (i) => `${head}${mod(ix[0] + i * k, 4) + 1}`
  }
  return null
}

/**
 * CTRL-DRAG on the fill handle (⌥-drag on a Mac): Excel's INVERSE fill. A
 * single number, which a plain drag copies, counts up by one; anything a plain
 * drag would continue as a series is copied instead. `null` means "do what the
 * plain drag does" is not the question — the caller always gets an answer.
 */
export function invertedFill(values: readonly unknown[], target: number): unknown[] {
  if (target <= 0 || !values.length) return []
  if (values.length === 1 && typeof values[0] === 'number' && Number.isFinite(values[0])) {
    const n = values[0]
    return Array.from({ length: target }, (_, i) => n + i)
  }
  return Array.from({ length: target }, (_, i) => values[i % values.length])
}

// --- stamps --------------------------------------------------------------------

const pad = (n: number): string => String(n).padStart(2, '0')

/**
 * ⌘; — today's date, as the text the typing path reads as a date. ISO because
 * that is what dash stores (datetime.ts: the file never holds a serial), and
 * LOCAL, because "today" is the reader's today, not Greenwich's.
 */
export const dateStamp = (d: Date): string =>
  `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** ⌘⇧; — the time now, hours and minutes, as Excel enters it. */
export const timeStamp = (d: Date): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`
