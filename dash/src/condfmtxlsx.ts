// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Conditional formatting, to and from .xlsx — `<conditionalFormatting>` and the
// `<dxf>` styles its rules point at.
//
// THE ORDER FLIPS. Excel's rules carry a `priority`, 1 the strongest, and the
// strongest rule wins a property both set. dash's list is in the opposite
// sense: the LAST rule to set a property wins it (condfmt.ts). So a column's
// rules go out last-first as priorities 1, 2, 3…, and come in sorted by
// priority DESCENDING. "Stop If True" is the same flag on both sides and means
// the same thing once the order is right: where it matches, nothing weaker
// paints the cell.
//
// A dash RULE BELONGS TO A COLUMN. Excel's belongs to a range. Two consequences:
//
//   • A rule that RANKS (a colour scale, data bars, an icon set, top/bottom,
//     above/below average, duplicates, unique) over SEVERAL columns ranks them
//     together. Splitting it into one rule per column would rank each column
//     alone and colour different cells, so such a rule is NOT imported, and is
//     counted in the finding. The same rule over part of one column is
//     imported only if it covers every data row; ranking a slice is another
//     answer.
//   • A rule that tests each cell on its own (cell value, text, blanks, dates)
//     means the same thing per column, so it is split across the columns it
//     covers and widened to the whole column, and the finding says so.
//
// FORMULA RULES cross through cfexpr.ts: Excel's `expression` (an A1 formula
// for the range's top-left cell) and dash's `formula` (a column expression)
// agree on a subset — same-row references, whole-column aggregates, a
// whitelist of functions — and only that subset is translated.
//
// DATES ARE NUMBERS IN EXCEL and ISO text in dash. A date column goes out as
// serials, so a rule on one must mean the same thing against serials: a
// comparison with a date goes out with the date as a serial (and comes back
// as the ISO date), while a rule that would read the dates differently — a
// ranking rule (dash ranks numbers only; Excel would rank the serials), a text
// test, `between` (dash compares numbers only) — is not carried either way.
//
// WHAT IS NOT CARRIED: formulas outside cfexpr.ts's subset, the date cases
// above, `stdDev` averages, icon sets this build cannot draw, ranges this
// reader cannot parse, theme colours (xlsx.ts `rgbOf` explains why only an
// explicit rgb is read), and Excel 2010's `x14` extension rules (in `extLst`,
// which this reader skips). Every one is counted, never guessed at.
//
// PURE: no DOM, no zip. xlsx.ts calls in with the sheet's XML and its own
// geometry, and gets rules or XML back.

import {
  DATE_PERIODS, ICON_SETS, defaultThresholds, isIconSet, stopsIfTrue,
  type CellStyle, type DatePeriod, type IconThreshold, type Rule,
} from './condfmt.ts'
import { colToLetters } from './a1.ts'
import { dashToExcel, excelToDash } from './cfexpr.ts'
import { t } from './i18n.ts'

/** A sheet column, as the translator and the date checks need it. */
export interface CfCol {
  id: string
  name: string
  type?: string
}

/** The kinds that rank the column's numbers: on dates, dash paints none. */
const RANKS_NUMBERS = new Set(['topN', 'topPercent', 'average', 'iconSet', 'colorScale', 'dataBar'])
const COMPARES = new Set(['>', '>=', '<', '<=', '=', '<>'])
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/
const NUMERIC_TYPES = new Set(['number', 'money', 'percent'])

/**
 * Whether a rule on a DATE column means the same thing against Excel's
 * serials (header). `cellValue` comparisons are the caller's to convert.
 */
function dateSafe(rule: Rule): boolean {
  if (RANKS_NUMBERS.has(rule.kind)) return false
  if (rule.kind !== 'cellValue') return true
  return rule.op === 'blank' || rule.op === 'notBlank' || COMPARES.has(rule.op)
}

// --- small XML helpers -------------------------------------------------------

// (a character that XML has no way to write is left out: one of them makes the whole file unreadable)
export const esc = (s: string): string => s
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;')

const point = (n: number): string => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '')
export const unesc = (s: string): string => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => point(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => point(parseInt(n, 16)))
  .replace(/&amp;/g, '&')

function attrsOf(s: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const m of s.matchAll(/([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const name = m[1].includes(':') ? m[1].slice(m[1].indexOf(':') + 1) : m[1]
    out.set(name, unesc(m[2] ?? m[3] ?? ''))
  }
  return out
}

/** Every `<name …>…</name>` or `<name …/>` (any namespace prefix but x14's). */
export function* tags(xml: string, name: string): Generator<{ a: Map<string, string>; body: string }> {
  // (one that nobody closes is looked for to the end of the sheet, each time)
  if (!new RegExp(`${name}\\s*>|${name}\\b[^>]*/>`).test(xml)) return
  const re = new RegExp(`<((?:[A-Za-z_][\\w.-]*:)?)${name}\\b([^>]*?)(\\/>|>([\\s\\S]*?)<\\/\\1${name}\\s*>)`, 'g')
  for (const m of xml.matchAll(re)) {
    if (m[1] === 'x14:') continue
    yield { a: attrsOf(m[2]), body: m[4] ?? '' }
  }
}

/** `#rgb`/`#rrggbb` → `FFRRGGBB`, or null for anything else. */
function argb(c: unknown): string | null {
  if (typeof c !== 'string') return null
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim())
  if (!m) return null
  const h = m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1]
  return `FF${h.toUpperCase()}`
}

/** `FFCC0000` → `#cc0000`; theme/indexed colours → undefined. */
export function hexOf(attrs: Map<string, string> | undefined): string | undefined {
  const raw = attrs?.get('rgb')
  if (!raw) return undefined
  const hex = raw.length === 8 ? raw.slice(2) : raw.length === 6 ? raw : ''
  return /^[0-9A-Fa-f]{6}$/.test(hex) ? `#${hex.toLowerCase()}` : undefined
}

const firstTag = (xml: string, name: string): { a: Map<string, string>; body: string } | undefined => {
  for (const x of tags(xml, name)) return x
  return undefined
}

// --- dxf (the style a matching cell wears) -----------------------------------

/** One `<dxf>` for a rule's style, or '' when it sets nothing Excel can hold. */
export function dxfXml(style: CellStyle | undefined): string {
  if (!style || typeof style !== 'object') return ''
  const fg = argb(style.color)
  const bg = argb(style.bg)
  const font = (style.bold ? '<b/>' : '') + (style.italic ? '<i/>' : '') + (fg ? `<color rgb="${fg}"/>` : '')
  // CT_Dxf's order: font, numFmt, fill. A solid dxf fill's colour is bgColor.
  return `<dxf>${font ? `<font>${font}</font>` : ''}` +
    `${bg ? `<fill><patternFill patternType="solid"><bgColor rgb="${bg}"/></patternFill></fill>` : ''}</dxf>`
}

/** What of the look of each `<dxf>` has no place here, in words. */
export function dxfsLost(stylesXml: string): string[][] {
  const block = firstTag(stylesXml, 'dxfs')
  return block ? [...tags(block.body, 'dxf')].map((d) => {
    const font = firstTag(d.body, 'font')?.body ?? '', fill = firstTag(d.body, 'fill')?.body ?? '', out: string[] = []
    const theme = [firstTag(font, 'color'), firstTag(fill, 'bgColor') ?? firstTag(fill, 'fgColor')].some((c) => c && !hexOf(c.a) && (c.a.has('theme') || c.a.has('indexed')))
    if (theme) out.push(t('colours of the workbook’s theme'))
    if (/<(?:\w+:)?(?:strike|u)\b(?![^>]*val="(?:0|false|none)")/.test(font)) out.push(t('underline and strikethrough'))
    if (/<(?:\w+:)?border\b[^>]*[^/]>[\s\S]*style="/.test(d.body)) out.push(t('borders'))
    return out
  }) : []
}

/** styles.xml `<dxfs>` → the dash style each one means. */
export function readDxfs(stylesXml: string): CellStyle[] {
  const block = firstTag(stylesXml, 'dxfs')
  if (!block) return []
  const out: CellStyle[] = []
  for (const d of tags(block.body, 'dxf')) {
    const st: CellStyle = {}
    const font = firstTag(d.body, 'font')
    if (font) {
      const on = (n: string): boolean => {
        const el = firstTag(font.body, n)
        if (!el) return false
        const v = el.a.get('val')
        return v !== '0' && v !== 'false'
      }
      if (on('b')) st.bold = true
      if (on('i')) st.italic = true
      const c = hexOf(firstTag(font.body, 'color')?.a)
      if (c) st.color = c
    }
    const fill = firstTag(d.body, 'fill')
    if (fill) {
      // Excel writes a dxf's solid colour as bgColor; some writers use fgColor
      const c = hexOf(firstTag(fill.body, 'bgColor')?.a) ?? hexOf(firstTag(fill.body, 'fgColor')?.a)
      if (c) st.bg = c
    }
    out.push(st)
  }
  return out
}

// --- export ------------------------------------------------------------------

export interface CondFmtOut {
  /** the `<conditionalFormatting>` elements, '' for none */
  xml: string
  /** rules that had no Excel spelling here */
  skipped: number
  /** why (fixed reasons, never document text) */
  reasons: string[]
}

/**
 * An Excel formula literal for a dash operand: a number, or quoted text.
 * `numeric`: the column holds numbers, where dash compares "100" AS 100 —
 * so it goes out as 100, or Excel would compare a number with text.
 */
function literal(v: unknown, numeric = false): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  if (typeof v === 'string') {
    const n = v.trim() === '' ? NaN : Number(v.trim())
    if (numeric && Number.isFinite(n)) return String(n)
    return `"${v.replace(/"/g, '""')}"`
  }
  return null
}

const CELL_IS: Record<string, string> = {
  '>': 'greaterThan', '>=': 'greaterThanOrEqual', '<': 'lessThan', '<=': 'lessThanOrEqual',
  '=': 'equal', '<>': 'notEqual', between: 'between',
}

/** Excel's own formula for each date period, as it writes them itself. */
function periodFormula(p: DatePeriod, a: string): string {
  switch (p) {
    case 'today': return `FLOOR(${a},1)=TODAY()`
    case 'yesterday': return `FLOOR(${a},1)=TODAY()-1`
    case 'tomorrow': return `FLOOR(${a},1)=TODAY()+1`
    case 'last7Days': return `AND(TODAY()-FLOOR(${a},1)<=6,FLOOR(${a},1)<=TODAY())`
    case 'thisWeek': return `AND(TODAY()-ROUNDDOWN(${a},0)<=WEEKDAY(TODAY())-1,ROUNDDOWN(${a},0)-TODAY()<=7-WEEKDAY(TODAY()))`
    case 'lastWeek': return `AND(TODAY()-ROUNDDOWN(${a},0)>=(WEEKDAY(TODAY())),TODAY()-ROUNDDOWN(${a},0)<(WEEKDAY(TODAY())+7))`
    case 'nextWeek': return `AND(ROUNDDOWN(${a},0)-TODAY()>(7-WEEKDAY(TODAY())),ROUNDDOWN(${a},0)-TODAY()<(15-WEEKDAY(TODAY())))`
    case 'thisMonth': return `AND(MONTH(${a})=MONTH(TODAY()),YEAR(${a})=YEAR(TODAY()))`
    case 'lastMonth': return `AND(MONTH(${a})=MONTH(EDATE(TODAY(),0-1)),YEAR(${a})=YEAR(EDATE(TODAY(),0-1)))`
    default: return `AND(MONTH(${a})=MONTH(EDATE(TODAY(),0+1)),YEAR(${a})=YEAR(EDATE(TODAY(),0+1)))`
  }
}

const cfvo = (type: string, val?: number, gt?: boolean): string =>
  `<cfvo type="${type}"${val !== undefined ? ` val="${val}"` : ''}${gt ? ' gte="0"' : ''}/>`

/**
 * One rule's `<cfRule>` (without priority, which the caller numbers), or null
 * when the rule has no Excel spelling.
 */
export function ruleXml(
  rule: Rule, a: string, dxf: (s: CellStyle | undefined) => number,
  at: { ci: number; cols: ReadonlyArray<CfCol>; rows: number; from: { r: number; c: number } },
): string | null {
  const style = (rule as { style?: CellStyle }).style
  const numeric = NUMERIC_TYPES.has(at.cols[at.ci]?.type ?? '')
  const d = (): string => ` dxfId="${dxf(style)}"`
  switch (rule.kind) {
    case 'cellValue': {
      const op = rule.op
      if (op === 'blank') return `<cfRule type="containsBlanks"${d()} PRI><formula>LEN(TRIM(${a}))=0</formula></cfRule>`
      if (op === 'notBlank') return `<cfRule type="notContainsBlanks"${d()} PRI><formula>LEN(TRIM(${a}))&gt;0</formula></cfRule>`
      if (op === 'contains' || op === 'startsWith' || op === 'endsWith') {
        if (typeof rule.value !== 'string' && typeof rule.value !== 'number') return null
        const text = String(rule.value)
        if (text.trim() === '') return null
        const q = literal(text) as string
        const [type, f] = op === 'contains'
          ? ['containsText', `NOT(ISERROR(SEARCH(${literal(text.replace(/[~*?]/g, '~$&'))},${a})))`]
          : op === 'startsWith'
            ? ['beginsWith', `LEFT(${a},LEN(${q}))=${q}`]
            : ['endsWith', `RIGHT(${a},LEN(${q}))=${q}`]
        return `<cfRule type="${type}"${d()} PRI operator="${type}" text="${esc(text)}"><formula>${esc(f)}</formula></cfRule>`
      }
      const xop = CELL_IS[op]
      const f1 = literal(rule.value, numeric)
      if (!xop || f1 === null) return null
      let fs = `<formula>${esc(f1)}</formula>`
      if (op === 'between') {
        const f2 = literal(rule.to, numeric)
        if (f2 === null) return null
        fs += `<formula>${esc(f2)}</formula>`
      }
      return `<cfRule type="cellIs"${d()} PRI operator="${xop}">${fs}</cfRule>`
    }
    case 'topN':
    case 'topPercent': {
      const n = Math.round(Number(rule.n))
      if (!(n >= 1)) return null
      return `<cfRule type="top10"${d()} PRI${rule.kind === 'topPercent' ? ' percent="1"' : ''}` +
        `${rule.bottom ? ' bottom="1"' : ''} rank="${Math.min(rule.kind === 'topPercent' ? 100 : 1000, n)}"/>`
    }
    case 'average':
      return `<cfRule type="aboveAverage"${d()} PRI${rule.below ? ' aboveAverage="0"' : ''}${rule.equal ? ' equalAverage="1"' : ''}/>`
    case 'duplicates':
      return `<cfRule type="duplicateValues"${d()} PRI/>`
    case 'unique':
      return `<cfRule type="uniqueValues"${d()} PRI/>`
    case 'dateOccurring':
      if (!(DATE_PERIODS as readonly string[]).includes(rule.period)) return null
      return `<cfRule type="timePeriod"${d()} PRI timePeriod="${rule.period}"><formula>${esc(periodFormula(rule.period, a))}</formula></cfRule>`
    case 'iconSet': {
      if (!isIconSet(rule.set)) return null
      const n = ICON_SETS[rule.set]
      const cuts = Array.isArray(rule.thresholds) && rule.thresholds.length === n - 1
        ? rule.thresholds : defaultThresholds(rule.set)
      const ok = cuts.every((c) => c && ['percent', 'percentile', 'num'].includes(c.type) && Number.isFinite(c.value))
      if (!ok) return null
      return `<cfRule type="iconSet" PRI><iconSet iconSet="${rule.set}"` +
        `${rule.iconOnly ? ' showValue="0"' : ''}${rule.reverse ? ' reverse="1"' : ''}>` +
        cfvo('percent', 0) + cuts.map((c) => cfvo(c.type, c.value, c.gt === true)).join('') +
        '</iconSet></cfRule>'
    }
    case 'colorScale': {
      const cs = Array.isArray(rule.colors) ? rule.colors : []
      const three = typeof cs[2] === 'string'
      const cols = (three ? [cs[0], cs[1], cs[2]] : [cs[0], cs[1]]).map(argb)
      if (cols.some((c) => c === null)) return null
      const lo = typeof rule.min === 'number' ? cfvo('num', rule.min) : cfvo('min')
      const hi = typeof rule.max === 'number' ? cfvo('num', rule.max) : cfvo('max')
      const mid = three ? (typeof rule.mid === 'number' ? cfvo('num', rule.mid) : cfvo('percent', 50)) : ''
      return `<cfRule type="colorScale" PRI><colorScale>${lo}${mid}${hi}` +
        `${cols.map((c) => `<color rgb="${c}"/>`).join('')}</colorScale></cfRule>`
    }
    case 'dataBar': {
      const c = argb(rule.color)
      if (!c) return null
      const lo = typeof rule.min === 'number' ? cfvo('num', rule.min) : cfvo('min')
      const hi = typeof rule.max === 'number' ? cfvo('num', rule.max) : cfvo('max')
      return `<cfRule type="dataBar" PRI><dataBar>${lo}${hi}<color rgb="${c}"/></dataBar></cfRule>`
    }
    case 'formula': {
      const f = dashToExcel(rule.expr, at.ci, at.cols, at.rows, at.from)
      if (f === null) return null
      return `<cfRule type="expression"${d()} PRI><formula>${esc(f)}</formula></cfRule>`
    }
    default:
      // any kind from a later build
      return null
  }
}

/** A date column's comparison operand as a serial, or null. */
function dateOperand(v: unknown, toSerial: (iso: string) => number | null): number | null {
  if (typeof v !== 'string' || !ISO_DATE.test(v.trim())) return null
  const n = toSerial(v.trim())
  return n !== null && Number.isFinite(n) ? n : null
}

/**
 * A rule as it must go out on a DATE column (header), or null when it cannot:
 * comparison operands become serials.
 */
function forDateExport(rule: Rule, toSerial: (iso: string) => number | null): Rule | null {
  if (!dateSafe(rule)) return null
  if (rule.kind !== 'cellValue' || !COMPARES.has(rule.op)) return rule
  const n = dateOperand(rule.value, toSerial)
  return n === null ? null : { ...rule, value: n }
}

/**
 * A sheet's conditional formats as worksheet XML.
 *
 * `cols` are the EXPORTED columns in sheet order (hidden ones are not
 * written, so their rules are not either); data rows are 2…rows+1 under the
 * header; `from`: where the header's first cell is, for a table on a
 * spreadsheet. `dxf` registers a style and returns its index in `<dxfs>`.
 */
export function writeCondFmt(
  condfmt: unknown, cols: ReadonlyArray<CfCol>, rows: number,
  dxf: (s: CellStyle | undefined) => number,
  toSerial: (iso: string) => number | null = () => null,
  from: { r: number; c: number; priority?: number } = { r: 0, c: 0 },
): CondFmtOut {
  if (!condfmt || typeof condfmt !== 'object' || rows < 1) return { xml: '', skipped: 0, reasons: [] }
  const map = condfmt as Record<string, unknown>
  let priority = from.priority ?? 0
  let skipped = 0
  const reasons = new Set<string>()
  const out: string[] = []
  cols.forEach((c, i) => {
    const list = map[c.id]
    if (!Array.isArray(list) || !list.length) return
    const L = colToLetters(from.c + i)
    const a = `${L}${from.r + 2}`
    const parts: string[] = []
    // last rule first: it is the strongest (header)
    for (let k = list.length - 1; k >= 0; k--) {
      let rule = list[k] as Rule
      if (!rule || typeof rule !== 'object') continue
      if (c.type === 'date') {
        const r = forDateExport(rule, toSerial)
        if (!r) { skipped++; reasons.add(t('rules on dates, which Excel compares as numbers')); continue }
        rule = r
      }
      const x = ruleXml(rule, a, dxf, { ci: i, cols, rows, from })
      if (x === null) {
        skipped++
        reasons.add(rule.kind === 'formula' ? t('formula rules') : t('rules with no Excel spelling'))
        continue
      }
      const pri = ` priority="${++priority}"${stopsIfTrue(rule) ? ' stopIfTrue="1"' : ''}`
      parts.push(x.replace(' PRI', pri))
    }
    if (parts.length) out.push(`<conditionalFormatting sqref="${L}${from.r + 2}:${L}${from.r + rows + 1}">${parts.join('')}</conditionalFormatting>`)
  })
  return { xml: out.join(''), skipped, reasons: [...reasons] }
}

// --- import ------------------------------------------------------------------

export interface CondFmtIn {
  /** column id → rules, in dash's order (weakest first) */
  condfmt: Record<string, Rule[]>
  /** rules not carried, and why (fixed reasons, never document text) */
  skipped: number
  reasons: string[]
  /** per-cell rules over part of a column, now on all of it */
  widened: number
}

const RANKING = new Set(['colorScale', 'dataBar', 'iconSet', 'top10', 'aboveAverage', 'duplicateValues', 'uniqueValues'])

/** A cell formula's single literal operand: a number or a "quoted" string. */
function readLiteral(f: string | undefined): number | string | null {
  if (f === undefined) return null
  const s = f.trim()
  if (/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return Number(s)
  const m = /^"((?:[^"]|"")*)"$/.exec(s)
  return m ? m[1].replace(/""/g, '"') : null
}

const XL_OP: Record<string, string> = {
  greaterThan: '>', greaterThanOrEqual: '>=', lessThan: '<', lessThanOrEqual: '<=',
  equal: '=', notEqual: '<>', between: 'between',
}

function readThreshold(a: Map<string, string>): IconThreshold | null {
  const type = a.get('type')
  const val = Number(a.get('val') ?? '0')
  if ((type !== 'percent' && type !== 'percentile' && type !== 'num') || !Number.isFinite(val)) return null
  return { type, value: val, ...(a.get('gte') === '0' ? { gt: true } : {}) }
}

/** The dash rule a `<cfRule>` means, or a reason it has none. */
export function toRule(a: Map<string, string>, body: string, dxfs: readonly CellStyle[]): Rule | { why: 'formula' | 'kind' } {
  const type = a.get('type') ?? ''
  const di = Number(a.get('dxfId'))
  const style: CellStyle = Number.isInteger(di) && dxfs[di] ? { ...dxfs[di] } : {}
  const formulas = [...tags(body, 'formula')].map((f) => unesc(f.body))
  const flag = (n: string): boolean => a.get(n) === '1' || a.get(n) === 'true'
  switch (type) {
    case 'cellIs': {
      const op = XL_OP[a.get('operator') ?? '']
      const v = readLiteral(formulas[0])
      if (!op || v === null) return { why: 'formula' }
      if (op === 'between') {
        const to = readLiteral(formulas[1])
        if (to === null) return { why: 'formula' }
        return { kind: 'cellValue', op: 'between', value: v, to, style }
      }
      return { kind: 'cellValue', op: op as '>', value: v, style }
    }
    case 'containsText': case 'beginsWith': case 'endsWith': {
      const text = a.get('text')
      if (!text) return { why: 'formula' }
      const op = type === 'containsText' ? 'contains' : type === 'beginsWith' ? 'startsWith' : 'endsWith'
      return { kind: 'cellValue', op, value: text, style }
    }
    case 'containsBlanks': return { kind: 'cellValue', op: 'blank', style }
    case 'notContainsBlanks': return { kind: 'cellValue', op: 'notBlank', style }
    case 'top10': {
      const rank = Number(a.get('rank') ?? '10')
      if (!(rank >= 1)) return { why: 'kind' }
      const bottom = flag('bottom') ? { bottom: true } : {}
      return flag('percent')
        ? { kind: 'topPercent', n: Math.min(100, Math.round(rank)), ...bottom, style }
        : { kind: 'topN', n: Math.round(rank), ...bottom, style }
    }
    case 'aboveAverage': {
      // a standard-deviation band has no dash rule yet
      if (a.has('stdDev')) return { why: 'kind' }
      const below = a.get('aboveAverage') === '0' || a.get('aboveAverage') === 'false'
      return { kind: 'average', ...(below ? { below: true } : {}), ...(flag('equalAverage') ? { equal: true } : {}), style }
    }
    case 'duplicateValues': return { kind: 'duplicates', style }
    case 'uniqueValues': return { kind: 'unique', style }
    case 'timePeriod': {
      const p = a.get('timePeriod') ?? ''
      if (!(DATE_PERIODS as readonly string[]).includes(p)) return { why: 'kind' }
      return { kind: 'dateOccurring', period: p as DatePeriod, style }
    }
    case 'iconSet': {
      const el = firstTag(body, 'iconSet')
      // the schema's default set when the attribute is absent
      const set = el?.a.get('iconSet') ?? '3TrafficLights1'
      if (!el || !isIconSet(set)) return { why: 'kind' }
      const vos = [...tags(el.body, 'cfvo')].map((c) => readThreshold(c.a))
      const n = ICON_SETS[set]
      if (vos.length !== n || vos.slice(1).some((v) => v === null)) return { why: 'kind' }
      const cuts = vos.slice(1) as IconThreshold[]
      const dflt = defaultThresholds(set)
      const isDefault = cuts.every((c, k) => c.type === dflt[k].type && c.value === dflt[k].value && !c.gt)
      return {
        kind: 'iconSet', set,
        ...(isDefault ? {} : { thresholds: cuts }),
        ...(el.a.get('reverse') === '1' ? { reverse: true } : {}),
        ...(el.a.get('showValue') === '0' ? { iconOnly: true } : {}),
      }
    }
    case 'colorScale': {
      const el = firstTag(body, 'colorScale')
      if (!el) return { why: 'kind' }
      const vos = [...tags(el.body, 'cfvo')].map((c) => c.a)
      const cols = [...tags(el.body, 'color')].map((c) => hexOf(c.a))
      if ((vos.length !== 2 && vos.length !== 3) || cols.length !== vos.length || cols.some((c) => !c)) return { why: 'kind' }
      const end = (v: Map<string, string>, edge: 'min' | 'max'): number | undefined | null =>
        v.get('type') === edge ? undefined : v.get('type') === 'num' && (v.get('val') ?? '').trim() !== '' && Number.isFinite(Number(v.get('val'))) ? Number(v.get('val')) : null
      const lo = end(vos[0], 'min')
      const hi = end(vos[vos.length - 1], 'max')
      if (lo === null || hi === null) return { why: 'kind' }
      let mid: number | undefined
      if (vos.length === 3) {
        const m = vos[1]
        if (m.get('type') === 'num') { mid = Number(m.get('val')); if (!Number.isFinite(mid)) return { why: 'kind' } }
        else if (!(m.get('type') === 'percent' && Number(m.get('val')) === 50)) return { why: 'kind' }
      }
      return {
        kind: 'colorScale',
        colors: (cols.length === 3 ? [cols[0], cols[1], cols[2]] : [cols[0], cols[1]]) as [string, string, string?],
        ...(lo !== undefined ? { min: lo } : {}), ...(hi !== undefined ? { max: hi } : {}),
        ...(mid !== undefined ? { mid } : {}),
      }
    }
    case 'dataBar': {
      const el = firstTag(body, 'dataBar')
      const color = el ? hexOf(firstTag(el.body, 'color')?.a) : undefined
      if (!el || !color) return { why: 'kind' }
      const vos = [...tags(el.body, 'cfvo')].map((c) => c.a)
      const pin = (v: Map<string, string> | undefined): number | undefined =>
        v?.get('type') === 'num' && Number.isFinite(Number(v.get('val'))) ? Number(v.get('val')) : undefined
      const lo = pin(vos[0])
      const hi = pin(vos[1])
      return { kind: 'dataBar', color, ...(lo !== undefined ? { min: lo } : {}), ...(hi !== undefined ? { max: hi } : {}) }
    }
    case 'expression': return { why: 'formula' }
    default: return { why: 'kind' }
  }
}

/** The largest sheet Excel has: 1,048,576 rows by 16,384 columns. */
const LAST_ROW = 1_048_575
const LAST_COL = 16_383

interface Box { top: number; bottom: number; left: number; right: number }

const colOf = (s: string): number => {
  let n = 0
  for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/**
 * One `sqref` part as a box, or null. Besides `A1` and `A1:B9`, the WHOLE
 * COLUMN (`A:A`, `$B:$D`) and WHOLE ROW (`1:1048576`) forms — what Excel
 * writes whenever a format was put on a whole column.
 */
export function sqrefBox(ref: string): Box | null {
  const r = ref.replace(/\$/g, '').toUpperCase()
  let m = /^([A-Z]{1,3})(\d{1,7})(?::([A-Z]{1,3})(\d{1,7}))?$/.exec(r)
  if (m) {
    const c1 = colOf(m[1]); const r1 = Number(m[2]) - 1
    const c2 = m[3] ? colOf(m[3]) : c1; const r2 = m[4] ? Number(m[4]) - 1 : r1
    if (r1 < 0 || r2 < 0) return null
    return { top: Math.min(r1, r2), bottom: Math.max(r1, r2), left: Math.min(c1, c2), right: Math.max(c1, c2) }
  }
  m = /^([A-Z]{1,3}):([A-Z]{1,3})$/.exec(r)
  if (m) {
    const c1 = colOf(m[1]); const c2 = colOf(m[2])
    return { top: 0, bottom: LAST_ROW, left: Math.min(c1, c2), right: Math.max(c1, c2) }
  }
  m = /^(\d{1,7}):(\d{1,7})$/.exec(r)
  if (m) {
    const r1 = Number(m[1]) - 1; const r2 = Number(m[2]) - 1
    if (r1 < 0 || r2 < 0) return null
    return { top: Math.min(r1, r2), bottom: Math.max(r1, r2), left: 0, right: LAST_COL }
  }
  return null
}

/**
 * A rule as it must come in on a DATE column (header), or null when it
 * cannot: a serial operand becomes the ISO date dash compares as text.
 */
function forDateImport(rule: Rule, fromSerial: (n: number) => string | null): Rule | null {
  if (!dateSafe(rule)) return null
  if (rule.kind !== 'cellValue' || !COMPARES.has(rule.op)) return rule
  if (typeof rule.value !== 'number') return null
  const iso = fromSerial(rule.value)
  return iso === null ? null : { ...rule, value: iso }
}

/**
 * A worksheet's conditional formats, as dash column rules.
 *
 * `cols[ci]` is the dash column at 0-based sheet column ci (undefined for
 * none); `firstData`/`lastData` are the data body's 0-based sheet rows;
 * `fromSerial` reads a date serial in the workbook's epoch.
 */
export function readCondFmt(
  sheetXml: string, dxfs: readonly CellStyle[],
  cols: ReadonlyArray<CfCol | undefined>, firstData: number, lastData: number,
  fromSerial: (n: number) => string | null = () => null,
): CondFmtIn {
  const found: Array<{ col: string; pri: number; rule: Rule }> = []
  let skipped = 0
  let widened = 0
  const reasons = new Set<string>()
  for (const cf of tags(sheetXml, 'conditionalFormatting')) {
    const parts = (cf.a.get('sqref') ?? '').trim().split(/\s+/).filter(Boolean)
    const boxes = parts.map(sqrefBox)
    const rules = [...tags(cf.body, 'cfRule')]
    // A range this reader cannot place is COUNTED, never dropped in silence.
    if (!parts.length || boxes.some((b) => b === null)) {
      if (rules.length) { skipped += rules.length; reasons.add(t('ranges dash cannot read')) }
      continue
    }
    const bx = boxes as Box[]
    // Excel writes a rule's formula for the top-left cell of the FIRST range
    const anchor = { row: bx[0].top, col: bx[0].left }
    const full = bx.every((b) => b.top <= firstData && b.bottom >= lastData)
    const lefts = new Set(bx.map((b) => b.left))
    const several = lefts.size > 1 || bx.some((b) => b.right !== b.left)
    // only columns that exist can hold a rule (a whole-row range is 16,384 wide)
    const colsHit = new Set<number>()
    for (const b of bx) for (let ci = b.left; ci <= Math.min(b.right, cols.length - 1); ci++) colsHit.add(ci)
    for (const r of rules) {
      const type = r.a.get('type') ?? ''
      const got = type === 'expression' ? null : toRule(r.a, r.body, dxfs)
      if (got && 'why' in got) {
        skipped++
        reasons.add(got.why === 'formula' ? t('formula rules') : t('kinds dash does not have'))
        continue
      }
      if (RANKING.has(type)) {
        if (several) { skipped++; reasons.add(t('rules ranking several columns together')); continue }
        if (!full) { skipped++; reasons.add(t('rules ranking part of a column')); continue }
      }
      const pri = Number(r.a.get('priority'))
      const stop = r.a.get('stopIfTrue') === '1' || r.a.get('stopIfTrue') === 'true'
      // per column: a formula's relative references shift, a date column
      // reads its operand as a date
      const perCol: Array<{ col: string; rule: Rule }> = []
      let lost: string | null = null
      for (const ci of colsHit) {
        const col = cols[ci]
        if (!col) continue
        let rule: Rule | null
        if (got === null) {
          const di = Number(r.a.get('dxfId'))
          const style: CellStyle = Number.isInteger(di) && dxfs[di] ? { ...dxfs[di] } : {}
          const f = firstTag(r.body, 'formula')
          const expr = f ? excelToDash(unesc(f.body), ci, anchor, cols, firstData, lastData) : null
          rule = expr === null ? null : { kind: 'formula', expr, style }
          if (!rule) { lost = t('formula rules'); break }
        } else {
          rule = structuredClone(got)
          if (col.type === 'date') {
            rule = forDateImport(rule, fromSerial)
            if (!rule) { lost = t('rules on dates, which Excel compares as numbers'); break }
          }
        }
        perCol.push({ col: col.id, rule: stop ? { ...rule, stopIfTrue: true } as unknown as Rule : rule })
      }
      // all of a rule or none of it: half a rule paints half the cells
      if (lost) { skipped++; reasons.add(lost); continue }
      if (!perCol.length) { skipped++; reasons.add(t('rules on cells outside the data')); continue }
      if (!RANKING.has(type) && !full) widened++
      for (const p of perCol) found.push({ ...p, pri: Number.isFinite(pri) ? pri : 1e9 })
    }
  }
  // weakest first: priority DESCENDING (header). Stable for equal priorities.
  found.sort((x, y) => y.pri - x.pri)
  const condfmt: Record<string, Rule[]> = {}
  for (const f of found) (condfmt[f.col] ??= []).push(f.rule)
  return { condfmt, skipped, reasons: [...reasons], widened }
}
