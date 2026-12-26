// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// THE FILTER OF A WORKSHEET, both ways: `<autoFilter>` with its conditions and the rows it hides, and dash's own
// (sheetfilter.ts). No parsing of XML here beyond the one element, which xlsx.ts hands in.
//
// WHAT IS HIDDEN IN THE FILE IS HIDDEN HERE, no row more or less. Excel does not say which column hides a row, so each
// condition gets the hidden rows that it does not let through, and what is left goes to one that dash cannot work out,
// or else to the first. A row that Excel shows is never hidden, whatever a condition makes of it.
//
// A CONDITION THAT DASH DOES NOT HAVE (two joined by "or", above average, this month, the top 10 percent, a colour) is
// kept as `{ op: 'excel', … }`: it hides the rows that it hid, "Apply again" leaves it, and it goes back to Excel as it
// was, but for colours and icons, which are said by numbers into Excel's own styles. The import names it.

import { colToLetters, formatRef, parseRange } from './a1.ts'
import { buildOrder, compare, fromPredicate, isBlank, matchKey, passes, toPredicate, type Predicate } from './filter.ts'
import type { CanvasSheet, StoredPredicate } from './model.ts'
import type { Runs } from './outline.ts'
import { FILTER, FILTER_BY, filterOf, filteredOut } from './sheetfilter.ts'
import { MAX_LINES } from './sync/lines.ts'

export interface Xml { attr(name: string): string | undefined; all(name: string): Xml[] }
/** a cell as dash holds it; what Excel shows of it; and, where dash has a date or a time as text, Excel's number */
export interface SeenCell { v: unknown; shown: string; n?: number }
/** What a number says in Excel in a cell without a format: at most ten digits. */
export function general(n: number): string {
  if (!Number.isFinite(n) || n === 0) return '0'
  const a = Math.abs(n)
  if (a >= 1e11 || a < 1e-9) { const [m, e] = n.toExponential(5).split('e'); return `${m.includes('.') ? m.replace(/0+$/, '').replace(/\.$/, '') : m}E${Number(e) < 0 ? '-' : '+'}${String(Math.abs(Number(e))).padStart(2, '0')}` }
  return String(Number(n.toFixed(Math.max(0, 10 - Math.max(1, Math.floor(Math.log10(a)) + 1)))))
}
const DAY = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d))?)?$/, PARTS = ['year', 'month', 'day', 'hour', 'minute', 'second']
type Fields = Record<string, unknown>

const OPS: Record<string, string> = { equal: 'equals', notEqual: 'notEquals', greaterThan: 'greater', lessThan: 'less', greaterThanOrEqual: 'greaterOrEqual', lessThanOrEqual: 'lessOrEqual' }
const DYNAMIC = /^(?:(?:above|below)Average|tomorrow|today|yesterday|(?:next|this|last)(?:Week|Month|Quarter|Year)|yearToDate|Q[1-4]|M(?:1[0-2]|[1-9]))$/
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const yes = (s: string | undefined, or: boolean): boolean => (s === undefined ? or : s === '1' || s === 'true')

/** `*a?b~*` in a text condition: the plain words, and where the stars are; null where a wildcard is inside. */
function stars(s: string): { text: string; start: boolean; end: boolean } | null {
  let text = '', start = false, end = false
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '~' && i + 1 < s.length && '*?~'.includes(s[i + 1])) { text += s[++i]; continue }
    if (s[i] === '?') return null
    if (s[i] === '*') { if (i === 0) start = true; else if (i === s.length - 1) end = true; else return null; continue }
    text += s[i]
  }
  return { text, start, end }
}
const starred = (s: string): string => s.replace(/[*?~]/g, '~$&')

/** One `<customFilter>` as a condition of dash's. `day`: what a number is in a column of dates. */
function custom(op: string, val: string, day: ((n: number) => string | null) | null): Predicate | null {
  const to = OPS[op]
  if (!to) return null
  const num = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(val.trim()) ? Number(val) : null
  if (num !== null) return { op: to, v: day?.(num) ?? num } as Predicate
  if (to !== 'equals' && to !== 'notEquals') return { op: to, v: val } as Predicate
  if (val.trim() === '') return { op: to === 'equals' ? 'isBlank' : 'notBlank' }
  const w = stars(val), not = to === 'notEquals'
  if (!w || w.text.trim() !== w.text || !w.text) return null // (blanks at the ends are nothing to dash)
  if (w.start && w.end) return { op: not ? 'notContains' : 'contains', v: w.text }
  if (w.start || w.end) return not ? null : { op: w.start ? 'endsWith' : 'startsWith', v: w.text }
  return { op: to, v: w.text } as Predicate
}

/** the condition of one `<filterColumn>`; `values`: it is a list, made of what the cells say */
function condition(fc: Xml, day: ((n: number) => string | null) | null): { where?: StoredPredicate; list?: { texts: string[]; blank: boolean; dates: Xml[] } } | null {
  const one = (n: string): Xml | undefined => fc.all(n)[0]
  const filters = one('filters')
  if (filters) return { list: { texts: filters.all('filter').map((f) => f.attr('val') ?? ''), blank: yes(filters.attr('blank'), false), dates: filters.all('dateGroupItem') } }
  const cf = one('customFilters')
  if (cf) {
    const said = cf.all('customFilter').slice(0, 2).map((f) => ({ op: f.attr('operator') ?? 'equal', val: f.attr('val') ?? '' })), and = yes(cf.attr('and'), false)
    if (!said.length) return null
    const [a, b] = said.map((x) => custom(x.op, x.val, day))
    if (said.length === 1 && a) return { where: fromPredicate(a) }
    // (the wrong way round nothing is between for Excel; dash turns them)
    const inOrder = (lo: unknown, hi: unknown): boolean => compare(lo, hi) <= 0
    if (and && a?.op === 'greaterOrEqual' && b?.op === 'lessOrEqual' && inOrder(a.v, b.v)) return { where: fromPredicate({ op: 'between', lo: a.v, hi: b.v }) }
    if (and && b?.op === 'greaterOrEqual' && a?.op === 'lessOrEqual' && inOrder(b.v, a.v)) return { where: fromPredicate({ op: 'between', lo: b.v, hi: a.v }) }
    // (before that day, or from the next: how "does not contain" a day goes out where the days have times, below)
    if (!and && day && a?.op === 'less' && b?.op === 'greaterOrEqual') {
      const from = Number(said[0].val), len = Number(said[1].val) - from, at = day(from)
      if (at !== null && ((Number.isInteger(from) && len === 1) || Math.abs(len - 1 / 1440) < 1e-9)) return { where: fromPredicate({ op: 'notContains', v: at }) }
    }
    return { where: { op: 'excel', of: 'custom', and, list: said } as unknown as StoredPredicate }
  }
  const top = one('top10')
  if (top) {
    const n = Number(top.attr('val')), up = yes(top.attr('top'), true)
    if (Number.isFinite(n) && n > 0 && !yes(top.attr('percent'), false)) return { where: { op: up ? 'topN' : 'bottomN', n } as unknown as StoredPredicate }
    return { where: { op: 'excel', of: 'percent', top: up, n: Number.isFinite(n) ? n : 10 } as unknown as StoredPredicate }
  }
  const dyn = one('dynamicFilter'), type = dyn?.attr('type') ?? ''
  if (dyn) return { where: { op: 'excel', of: DYNAMIC.test(type) ? 'dynamic' : 'other', ...(DYNAMIC.test(type) ? { type } : {}) } as unknown as StoredPredicate }
  if (one('colorFilter')) return { where: { op: 'excel', of: 'colour' } as unknown as StoredPredicate }
  if (one('iconFilter')) return { where: { op: 'excel', of: 'icon' } as unknown as StoredPredicate }
  return null // (only says that the button is hidden)
}

/** `<dateGroupItem year="2026" month="3" dateTimeGrouping="month"/>` and more of them: is this date in one? */
function dateGroups(l: Xml[]): (v: unknown) => boolean {
  const has = new Set(l.map((g) => PARTS.slice(0, PARTS.indexOf(g.attr('dateTimeGrouping') ?? 'year') + 1).map((p) => Number(g.attr(p))).join('-')))
  has.delete('')
  return (v) => {
    const m = has.size && typeof v === 'string' ? DAY.exec(v) : null
    let at = ''
    return !!m && PARTS.some((_, i) => has.has(at += (i ? '-' : '') + Number(m[i + 1] ?? 0)))
  }
}

const runsOf = (rows: number[]): Array<[number, number]> => {
  const out: Array<[number, number]> = []
  for (const r of rows) { const p = out[out.length - 1]; if (p && p[1] === r - 1) p[1] = r; else out.push([r, r]) }
  return out
}

/** cells looked at for one sheet's conditions, at most */
const WORK = 8_000_000

/** The filter of a worksheet as dash's fields. `hid`: the rows that are hidden in the file, in order; `grouped`: may a group hide
 *  this one? `last`: the last row with a cell in it. */
export function filterFromXlsx(af: Xml, hid: readonly number[], at: (row: number, col: number) => SeenCell, day: (n: number) => string | null, time: (n: number) => string | null, last: number, grouped: (row: number) => boolean):
  { fields: Fields; rows: Set<number>; unknown: number[]; lost: number[] } | null {
  const box = parseRange((af.attr('ref') ?? '').replace(/\$/g, ''))
  if (!box || box.to.row < box.from.row || box.to.col < box.from.col) return null
  const { from, to } = box, ref = `${formatRef({ ...from, absRow: false, absCol: false })}:${formatRef({ ...to, absRow: false, absCol: false })}`
  const hidden = hid.filter((r) => r > from.row && r <= to.row), gone = new Set(hidden)
  const cols: Array<{ c: number; where: StoredPredicate; hides: number[] }> = [], unknown: number[] = [], lost: number[] = []
  let work = 0
  for (const fc of af.all('filterColumn')) {
    const c = from.col + Number(fc.attr('colId') ?? NaN)
    if (!isInt(c) || c > to.col || cols.some((x) => x.c === c)) continue
    // (…and below the last cell there is nothing to ask about; a file with thousands of conditions is not worked out)
    const deep = Math.max(0, Math.min(last, to.row) - from.row), n = (work += deep) > WORK ? 0 : deep, cells = Array.from({ length: n }, (_, i) => at(from.row + 1 + i, c))
    const kind = cells.find((x) => x.n !== undefined && typeof x.v === 'string')?.v as string | undefined, got = condition(fc, kind === undefined ? null : DAY.test(kind) ? day : time)
    if (!got) continue
    let where = got.where
    if (got.list) {
      // the list says texts as Excel shows them; here it is made of the values that they stand for, and of the texts
      // that no cell says. A row that shows and is not in it has been changed since, unless there is such a text,
      // which may be how Excel shows just this one.
      const { texts, blank, dates } = got.list, word = (x: string): string => x.trim().toLowerCase(), said = new Map(texts.filter((x) => !isBlank(x)).map((x) => [word(x), x])), keys = new Map(texts.map((x) => [matchKey(x), word(x)])), inOne = dateGroups(dates), values = new Map<string, unknown>(), others = new Map<string, unknown>(), left = new Set(said.keys())
      cells.forEach((x, i) => {
        if (isBlank(x.v)) return
        const k = matchKey(x.v), shown = word(x.shown), as = said.has(shown) ? shown : keys.get(k)
        if (as !== undefined) left.delete(as)
        if (values.has(k)) return
        if (as !== undefined || inOne(x.v)) values.set(k, x.v)
        else if (!gone.has(from.row + 1 + i)) others.set(k, x.v)
      })
      if (left.size) for (const [k, v] of others) values.set(k, v)
      for (const x of left) values.set(matchKey(said.get(x)), said.get(x))
      if (blank) values.set(matchKey(null), null)
      where = { op: 'isOneOf', values: [...values.values()] } as unknown as StoredPredicate
    }
    // (Excel's conditions on text never fit a number, dash's do; two conditions made one are about days)
    const words = fc.all('customFilter').length < 2 && /^(?:contains|notContains|startsWith|endsWith)$/.test(where!.op) ? toPredicate(where!) : null, turns = words?.op === 'notContains'
    if (words && cells.some((x) => (typeof x.v === 'number' || x.n !== undefined) && passes(x.v, words) === !turns)) where = { op: 'excel', of: 'custom', and: false, list: fc.all('customFilter').slice(0, 1).map((f) => ({ op: f.attr('operator') ?? 'equal', val: f.attr('val') ?? '' })) } as unknown as StoredPredicate
    const pred = toPredicate(where!), keep = pred && new Set(buildOrder(n, (_c, i) => cells[i].v, [{ col: 'c', pred }], []))
    if (!pred) { unknown.push(c); if (!['custom', 'percent', 'dynamic'].includes(String((where as unknown as Fields).of))) lost.push(c) }
    cols.push({ c, where: where!, hides: keep ? hidden.filter((r) => !keep.has(r - from.row - 1)) : [] })
  }
  const fields: Fields = { [FILTER]: { ref, n: 1 } }
  if (!cols.length) return { fields, rows: new Set(), unknown, lost } // (what is hidden there was hidden by hand)
  // (a row in a group that no condition hides is folded away)
  const why = new Set(cols.flatMap((x) => x.hides)), rest = hidden.filter((r) => !why.has(r) && (unknown.length > 0 || !grouped(r))), who = cols.find((x) => unknown.includes(x.c)) ?? cols[0]
  if (rest.length) who.hides = [...new Set([...who.hides, ...rest])].sort((a, b) => a - b)
  cols.forEach((x, i) => { fields[`${FILTER_BY}${(i + 1).toString(36).padStart(4, '0')}-xl`] = { n: 1, c: x.c, where: x.where, hidden: runsOf(x.hides) } })
  return { fields, rows: new Set([...why, ...rest]), unknown, lost }
}

// --- out ------------------------------------------------------------------------------------

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[\t\n\r]/g, (c) => `&#${c.charCodeAt(0)};`)
const cf = (op: string, val: string): string => `<customFilter${op === 'equal' ? '' : ` operator="${op}"`} val="${esc(val)}"/>`
const customs = (l: string[], and = false): string => `<customFilters${and ? ' and="1"' : ''}>${l.join('')}</customFilters>`
const EXCEL: Record<string, string> = Object.fromEntries(Object.entries(OPS).map(([k, v]) => [v, k]))
/** Excel's own dialog takes no more */
const TOP_MAX = 500

function conditionXml(where: StoredPredicate, cells: () => SeenCell[], number: (v: string) => number | null): string | null {
  const w = where as unknown as Fields
  if (w.op === 'excel') {
    if (w.of === 'custom' && Array.isArray(w.list)) {
      const l = w.list.slice(0, 2).filter((x): x is { op: string; val: string } => !!x && typeof x === 'object' && Object.hasOwn(OPS, String((x as Fields).op)) && typeof (x as Fields).val === 'string')
      return l.length ? customs(l.map((x) => cf(x.op, x.val)), w.and === true) : null
    }
    if (w.of === 'percent' && typeof w.n === 'number' && w.n >= 1 && w.n <= 100) return `<top10${w.top === false ? ' top="0"' : ''} percent="1" val="${w.n}"/>`
    return w.of === 'dynamic' && typeof w.type === 'string' && DYNAMIC.test(w.type) ? `<dynamicFilter type="${w.type}"/>` : null
  }
  const p = toPredicate(where)
  if (!p) return null
  // (a day is a number in Excel where the column has days, and a text where they are texts)
  const dated = 'v' in p || p.op === 'between' ? cells().some((x) => x.n !== undefined) : false
  const said = (v: unknown): string => { const n = dated && typeof v === 'string' ? number(v) : null; return n !== null ? String(n) : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : typeof v === 'number' ? String(v) : starred(String(v ?? '')) }
  switch (p.op) {
    case 'isBlank': return '<filters blank="1"/>'
    case 'notBlank': return customs([cf('notEqual', ' ')])
    case 'equals': return isBlank(p.v) ? '<filters blank="1"/>' : customs([cf('equal', said(p.v))])
    case 'notEquals': return customs([cf('notEqual', isBlank(p.v) ? ' ' : said(p.v))])
    case 'greater': case 'less': case 'greaterOrEqual': case 'lessOrEqual': return isBlank(p.v) ? null : customs([cf(EXCEL[p.op], said(p.v))])
    case 'contains': return customs([cf('equal', `*${starred(p.v)}*`)])
    case 'notContains': {
      // (not that day, or that minute, of days with a time: before it, or after it)
      const day = dated && typeof p.v === 'string' && /^\d{4}-\d\d-\d\d(?: \d\d:\d\d)?$/.test(p.v) ? number(p.v) : null
      if (day !== null) return customs([cf('lessThan', String(day)), cf('greaterThanOrEqual', String(day + (String(p.v).length > 10 ? 1 / 1440 : 1)))])
      return customs([cf('notEqual', `*${starred(p.v)}*`)])
    }
    case 'startsWith': return customs([cf('equal', `${starred(p.v)}*`)])
    case 'endsWith': return customs([cf('equal', `*${starred(p.v)}`)])
    case 'between': {
      const turned = !isBlank(p.lo) && !isBlank(p.hi) && compare(p.lo, p.hi) > 0, [lo, hi] = turned ? [p.hi, p.lo] : [p.lo, p.hi]
      const l = [...(isBlank(lo) ? [] : [cf('greaterThanOrEqual', said(lo))]), ...(isBlank(hi) ? [] : [cf('lessThanOrEqual', said(hi))])]
      return l.length ? customs(l, l.length > 1) : null
    }
    case 'topN': case 'bottomN': return p.n >= 1 && p.n <= TOP_MAX ? `<top10${p.op === 'bottomN' ? ' top="0"' : ''} val="${Math.floor(p.n)}"/>` : null
    case 'isOneOf': {
      const left = new Map([...p.set].map((v) => [matchKey(v), v])), blank = left.delete(matchKey(null)), texts = new Set<string>(), days = new Set<string>()
      const add = (v: unknown, shown: string, n?: number): void => {
        const m = n !== undefined && typeof v === 'string' ? DAY.exec(v) : null
        if (!m) { texts.add(shown); return }
        days.add(`<dateGroupItem ${PARTS.slice(0, m[4] ? 6 : 3).map((k, i) => `${k}="${Number(m[i + 1] ?? 0)}"`).join(' ')} dateTimeGrouping="${m[4] ? 'second' : 'day'}"/>`)
      }
      const found = new Set<string>()
      for (const x of cells()) { const k = matchKey(x.v); if (left.has(k)) { found.add(k); add(x.v, x.shown, x.n) } }
      for (const [k, v] of left) if (!found.has(k)) add(v, typeof v === 'boolean' ? String(v).toUpperCase() : typeof v === 'number' ? general(v) : String(v))
      return blank || texts.size || days.size ? `<filters${blank ? ' blank="1"' : ''}>${[...texts].map((x) => `<filter val="${esc(x)}"/>`).join('')}${[...days].join('')}</filters>` : null
    }
  }
}

/** dash's filter as `<autoFilter>`: its range in absolute terms, the rows it hides, and the columns whose condition stays behind. */
export function filterToXlsx(sheet: CanvasSheet, at: (row: number, col: number) => SeenCell, number: (v: string) => number | null, last: number): { xml: string; ref: string; hidden: Runs; lost: string[] } | null {
  const all = filterOf(sheet)
  if (!all || all.r0 >= MAX_LINES.row || all.c0 >= MAX_LINES.col) return null
  const f = { ...all, r1: Math.min(all.r1, MAX_LINES.row - 1), c1: Math.min(all.c1, MAX_LINES.col - 1), by: all.by.filter((b) => b.c < MAX_LINES.col) }
  const lost: string[] = [], corner = (row: number, col: number, abs: boolean): string => formatRef({ row, col, absRow: abs, absCol: abs })
  const cols = f.by.map((b) => {
    const xml = conditionXml(b.where, () => Array.from({ length: Math.max(0, Math.min(f.r1, last) - f.r0) }, (_, i) => at(f.r0 + 1 + i, b.c)), number)
    if (xml === null) lost.push(colToLetters(b.c))
    return xml === null ? '' : `<filterColumn colId="${b.c - f.c0}">${xml}</filterColumn>`
  }).join('')
  const ref = (abs: boolean): string => `${corner(f.r0, f.c0, abs)}:${corner(f.r1, f.c1, abs)}`
  return { xml: cols ? `<autoFilter ref="${ref(false)}">${cols}</autoFilter>` : `<autoFilter ref="${ref(false)}"/>`, ref: ref(true), hidden: filteredOut(sheet).flatMap(([a, b, l]): Runs => (a > last ? [] : [[a, Math.min(b, last), l]])), lost }
}
