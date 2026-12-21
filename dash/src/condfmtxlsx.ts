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
// WHAT IS NOT CARRIED: `expression` rules (their A1 formula would need
// translating into dash's column-named one — left for a pass with a real
// translator), `stdDev` averages, icon sets this build cannot draw, theme
// colours (xlsx.ts `rgbOf` explains why only an explicit rgb is read), and
// Excel 2010's `x14` extension rules (in `extLst`, which this reader skips).
// Every one is counted, never guessed at.
//
// PURE: no DOM, no zip. xlsx.ts calls in with the sheet's XML and its own
// geometry, and gets rules or XML back.

import {
  DATE_PERIODS, ICON_SETS, defaultThresholds, isIconSet, stopsIfTrue,
  type CellStyle, type DatePeriod, type IconThreshold, type Rule,
} from './condfmt.ts'
import { colToLetters } from './a1.ts'
import { refBox } from './datavalid.ts'
import { t } from './i18n.ts'

// --- small XML helpers -------------------------------------------------------

const esc = (s: string): string => s
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;')

const unesc = (s: string): string => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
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
function* tags(xml: string, name: string): Generator<{ a: Map<string, string>; body: string }> {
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
function hexOf(attrs: Map<string, string> | undefined): string | undefined {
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
  /** rules that had no Excel spelling here (formula rules, mostly) */
  skipped: number
}

/** An Excel formula literal for a dash operand: a number, or quoted text. */
function literal(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  if (typeof v === 'string') return `"${v.replace(/"/g, '""')}"`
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
function ruleXml(rule: Rule, a: string, dxf: (s: CellStyle | undefined) => number): string | null {
  const style = (rule as { style?: CellStyle }).style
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
          ? ['containsText', `NOT(ISERROR(SEARCH(${q},${a})))`]
          : op === 'startsWith'
            ? ['beginsWith', `LEFT(${a},LEN(${q}))=${q}`]
            : ['endsWith', `RIGHT(${a},LEN(${q}))=${q}`]
        return `<cfRule type="${type}"${d()} PRI operator="${type}" text="${esc(text)}"><formula>${esc(f)}</formula></cfRule>`
      }
      const xop = CELL_IS[op]
      const f1 = literal(rule.value)
      if (!xop || f1 === null) return null
      let fs = `<formula>${esc(f1)}</formula>`
      if (op === 'between') {
        const f2 = literal(rule.to)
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
    default:
      // `formula` (dash's column-named expression has no A1 translation yet)
      // and any kind from a later build.
      return null
  }
}

/**
 * A sheet's conditional formats as worksheet XML.
 *
 * `cols` are the EXPORTED columns in sheet order (hidden ones are not
 * written, so their rules are not either); data rows are 2…rows+1 under the
 * header. `dxf` registers a style and returns its index in `<dxfs>`.
 */
export function writeCondFmt(
  condfmt: unknown, cols: ReadonlyArray<{ id: string }>, rows: number,
  dxf: (s: CellStyle | undefined) => number,
): CondFmtOut {
  if (!condfmt || typeof condfmt !== 'object' || rows < 1) return { xml: '', skipped: 0 }
  const map = condfmt as Record<string, unknown>
  let priority = 0
  let skipped = 0
  const out: string[] = []
  cols.forEach((c, i) => {
    const list = map[c.id]
    if (!Array.isArray(list) || !list.length) return
    const L = colToLetters(i)
    const a = `${L}2`
    const parts: string[] = []
    // last rule first: it is the strongest (header)
    for (let k = list.length - 1; k >= 0; k--) {
      const rule = list[k] as Rule
      if (!rule || typeof rule !== 'object') continue
      const x = ruleXml(rule, a, dxf)
      if (x === null) { skipped++; continue }
      const pri = ` priority="${++priority}"${stopsIfTrue(rule) ? ' stopIfTrue="1"' : ''}`
      parts.push(x.replace(' PRI', pri))
    }
    if (parts.length) out.push(`<conditionalFormatting sqref="${L}2:${L}${rows + 1}">${parts.join('')}</conditionalFormatting>`)
  })
  return { xml: out.join(''), skipped }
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
function toRule(a: Map<string, string>, body: string, dxfs: readonly CellStyle[]): Rule | { why: 'formula' | 'kind' } {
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
        v.get('type') === edge ? undefined : v.get('type') === 'num' ? Number(v.get('val')) : null
      const lo = end(vos[0], 'min')
      const hi = end(vos[vos.length - 1], 'max')
      if (lo === null || hi === null) return { why: 'kind' }
      let mid: number | undefined
      if (vos.length === 3) {
        const m = vos[1]
        if (m.get('type') === 'num') mid = Number(m.get('val'))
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

/**
 * A worksheet's conditional formats, as dash column rules.
 *
 * `colIdAt(ci)` gives the dash column for a 0-based sheet column (undefined
 * for none); `firstData`/`lastData` are the data body's 0-based sheet rows.
 */
export function readCondFmt(
  sheetXml: string, dxfs: readonly CellStyle[],
  colIdAt: (ci: number) => string | undefined, firstData: number, lastData: number,
): CondFmtIn {
  const found: Array<{ col: string; pri: number; rule: Rule }> = []
  let skipped = 0
  let widened = 0
  const reasons = new Set<string>()
  for (const cf of tags(sheetXml, 'conditionalFormatting')) {
    const sqref = cf.a.get('sqref')
    if (!sqref) continue
    const boxes = sqref.trim().split(/\s+/).map((r) => refBox(r.replace(/\$/g, ''))).filter((b): b is NonNullable<typeof b> => !!b)
    if (!boxes.length) continue
    for (const r of tags(cf.body, 'cfRule')) {
      const got = toRule(r.a, r.body, dxfs)
      if ('why' in got) {
        skipped++
        reasons.add(got.why === 'formula' ? t('formula rules') : t('kinds dash does not have'))
        continue
      }
      const type = r.a.get('type') ?? ''
      const full = boxes.every((b) => b.top <= firstData && b.bottom >= lastData)
      const colsHit = new Set<number>()
      for (const b of boxes) for (let ci = b.left; ci <= b.right; ci++) colsHit.add(ci)
      if (RANKING.has(type)) {
        if (colsHit.size !== 1) { skipped++; reasons.add(t('rules ranking several columns together')); continue }
        if (!full) { skipped++; reasons.add(t('rules ranking part of a column')); continue }
      } else if (!full) widened++
      const pri = Number(r.a.get('priority'))
      const rule: Rule = r.a.get('stopIfTrue') === '1' || r.a.get('stopIfTrue') === 'true'
        ? { ...got, stopIfTrue: true } as unknown as Rule : got
      let placed = false
      for (const ci of colsHit) {
        const col = colIdAt(ci)
        if (!col) continue
        placed = true
        found.push({ col, pri: Number.isFinite(pri) ? pri : 1e9, rule: structuredClone(rule) })
      }
      if (!placed) { skipped++; reasons.add(t('rules on cells outside the data')) }
    }
  }
  // weakest first: priority DESCENDING (header). Stable for equal priorities.
  found.sort((x, y) => y.pri - x.pri)
  const condfmt: Record<string, Rule[]> = {}
  for (const f of found) (condfmt[f.col] ??= []).push(f.rule)
  return { condfmt, skipped, reasons: [...reasons], widened }
}
