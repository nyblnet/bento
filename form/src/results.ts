// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What the owner reads out of the responses: a summary per question and a
// CSV of everything. Pure; no DOM.
//
// Rules this module holds:
//
//   1. A TEST RESPONSE IS NEVER COUNTED unless the owner's filter asks for
//      it. filterResponses() is the one filter (counted() is it with the
//      default), and the summary and both exports start from it.
//   2. A STORED ANSWER IS STILL A STRANGER'S DATA. Every answer is read
//      through logic.ts cleanAnswer, so a value of the wrong type or naming
//      an option the question does not have counts as no answer.
//   3. NOTHING IS HIDDEN BY LATER EDITS TO THE LOGIC. Results do not re-run
//      showIf: what was collected is shown, even if the form has since
//      changed which questions appear.
//   4. THE CSV IS OPENED BY SPREADSHEETS. A text cell that a spreadsheet
//      would run as a formula is defused with a leading apostrophe; numeric
//      columns stay real numbers.
//   5. A CALCULATION IS A COLUMN OF ITS OWN, after the questions', named by
//      the variable's name and holding a number (logic.ts storedVars).

import { OTHER_ID, isLangCode, isSafeId, questions, responseList } from './model.ts'
import type { Answer, FormDoc, Item, MatrixAnswer, Response, Var } from './model.ts'
import type { Bin, ItemSummary, Nps, OptionCount, RankMean, ResultsFilter, RowSummary, Timeline } from './contract.ts'
import { cleanAnswer, hasOther, otherText, ratingMax, scaleRange, storedVars, varsList } from './logic.ts'
import { readFile } from './attach.ts'
import { isMultilingual } from './lang.ts'

/** The fixed rows of the summary. English here (this module is pure); a view
 *  translates them by id. The CSV uses OTHER_LABEL as it is. */
export const OTHER_LABEL = 'Other'

/** The responses a summary counts: those the filter keeps (by default every
 *  one not marked as a test), oldest first. */
export function counted(doc: FormDoc, filter?: ResultsFilter): Response[] {
  return filterResponses(doc, filter)
}

/** A response's answer to one question, cleaned (rule 2), or undefined. */
export const answerOf = (item: Item, r: Response): Answer | undefined => {
  const a = r.answers
  return a && typeof a === 'object' && Object.hasOwn(a, item.id) ? cleanAnswer(item, a[item.id]) : undefined
}

// ───────────────────────────────────────────────────────────────── filter

/** The question types a filter can name: one answer out of a fixed few. */
export const FILTER_TYPES: readonly Item['type'][] = ['choice', 'dropdown', 'multi', 'yesno']

const pad = (n: number): string => String(n).padStart(2, '0')

/** `at` as the day it was on the respondent's clock, read in this viewer's
 *  time zone: YYYY-MM-DD, or '' when it is not a time. */
export function localDay(at: number): string {
  const d = new Date(at)
  if (typeof at !== 'number' || Number.isNaN(d.getTime())) return ''
  return `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** Every response the filter keeps, oldest first. Test responses only with
 *  `tests`; a day bound that is not YYYY-MM-DD is ignored. */
export function filterResponses(doc: FormDoc, f: ResultsFilter = {}): Response[] {
  const from = typeof f.from === 'string' && DAY.test(f.from) ? f.from : ''
  const to = typeof f.to === 'string' && DAY.test(f.to) ? f.to : ''
  const item = typeof f.q === 'string' && typeof f.v === 'string'
    ? questions(doc).find((q) => q.id === f.q && FILTER_TYPES.includes(q.type))
    : undefined
  return responseList(doc).filter((r) => {
    if (r.test === true && f.tests !== true) return false
    if (from || to) {
      const day = localDay(r.at)
      if (!day || (from && day < from) || (to && day > to)) return false
    }
    if (item) {
      const a = answerOf(item, r)
      if (Array.isArray(a) ? !a.includes(f.v as string) : a !== f.v) return false
    }
    return true
  })
}

// ───────────────────────────────────────────────────────────────── charts' numbers

/** Days in a timeline before it is drawn by month instead, and months
 *  before it is drawn by year. */
const MAX_DAYS = 366
const MAX_MONTHS = 240

/** Responses per day by the respondent's clock (rule: it is THEIR clock, so a
 *  wrong one puts a response on a wrong day; it is shown, never trusted).
 *  From the first day to the last, every day in between included at zero; by
 *  month past a year, by year past twenty. A time outside the years 0001..9999
 *  is left out of the timeline (one stranger's clock must not make it a
 *  million columns long). */
export function perDay(rs: Response[]): Timeline {
  const days = rs.map((r) => localDay(r.at)).filter((d) => DAY.test(d) && d >= '0001').sort()
  if (!days.length) return { unit: 'day', bins: [] }
  const n = new Map<string, number>()
  const [y0, m0, d0] = days[0].split('-').map(Number)
  const [y1, m1, d1] = days[days.length - 1].split('-').map(Number)
  // setUTCFullYear, not Date.UTC: that one reads a year under 100 as 19xx
  const utc = (y: number, m: number, d: number): number => new Date(0).setUTCFullYear(y, m - 1, d)
  const start = utc(y0, m0, d0)
  const span = Math.round((utc(y1, m1, d1) - start) / 86_400_000) + 1
  const months = (y1 - y0) * 12 + (m1 - m0) + 1
  const unit = span <= MAX_DAYS ? 'day' : months <= MAX_MONTHS ? 'month' : 'year'
  const keyOf = (d: string): string => (unit === 'day' ? d : unit === 'month' ? d.slice(0, 7) : d.slice(0, 4))
  for (const d of days) { const k = keyOf(d); n.set(k, (n.get(k) ?? 0) + 1) }
  const bins: { key: string; n: number }[] = []
  if (unit === 'day') {
    for (let i = 0; i < span; i++) {
      const d = new Date(start + i * 86_400_000)
      const k = `${String(d.getUTCFullYear()).padStart(4, '0')}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
      bins.push({ key: k, n: n.get(k) ?? 0 })
    }
  } else if (unit === 'month') {
    for (let y = y0, m = m0; y < y1 || (y === y1 && m <= m1); m === 12 ? (y++, m = 1) : m++) {
      const k = `${String(y).padStart(4, '0')}-${pad(m)}`
      bins.push({ key: k, n: n.get(k) ?? 0 })
    }
  } else {
    for (let y = y0; y <= y1; y++) {
      const k = String(y).padStart(4, '0')
      bins.push({ key: k, n: n.get(k) ?? 0 })
    }
  }
  return { unit, bins }
}

/** 1, 2 or 5 times a power of ten: the smallest one at least `raw`. */
function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(raw))
  for (const m of [1, 2, 5, 10]) if (m * p >= raw) return m * p
  return 10 * p
}

/** Edges that read well: `x` rounded to the decimals step `w` has, when that
 *  is a sane number of decimals; else as it is. */
function roundTo(x: number, w: number): number {
  const dec = -Math.floor(Math.log10(w))
  if (dec <= 0) return Math.round(x / w) * w
  return dec <= 100 ? Number(x.toFixed(dec)) : x
}

/** Every edge finite and each one past the last, so no column is empty of
 *  width (a stranger's answer can be any finite number, 1e308 or 5e-324). */
const sane = (edges: number[]): boolean => edges.every((e, i) => Number.isFinite(e) && (i === 0 || e > edges[i - 1]))

/** Columns from edges: x goes in the column `at(x)` says, clamped. */
function fill(edges: number[], xs: number[], at: (x: number) => number): Bin[] {
  const out: Bin[] = []
  for (let i = 0; i + 1 < edges.length; i++) out.push({ lo: edges[i], hi: edges[i + 1], n: 0 })
  for (const x of xs) {
    const i = at(x)
    out[Math.min(out.length - 1, Math.max(0, Number.isFinite(i) ? i : 0))].n++
  }
  return out
}

/** Number answers in columns. A few whole numbers (12 or fewer values from
 *  lowest to highest) get a column each; otherwise up to 10 columns of a round
 *  width, the last one closed at both ends. Any finite numbers, however far
 *  apart or close together, give at most 11 columns: never a hang, never a
 *  throw (rule 2: the answers are a stranger's). */
export function histogram(nums: number[]): Bin[] {
  const xs = nums.filter((x) => Number.isFinite(x))
  if (!xs.length) return []
  let lo = Infinity, hi = -Infinity
  for (const x of xs) { if (x < lo) lo = x; if (x > hi) hi = x }
  // safe integers only: past 2^53 a `v++` stops moving
  if (xs.every(Number.isSafeInteger) && hi - lo < 12) {
    const out: Bin[] = []
    for (let v = lo; v <= hi; v++) out.push({ lo: v, hi: v, n: 0 })
    for (const x of xs) out[x - lo].n++
    return out
  }
  if (lo === hi) return [{ lo, hi, n: xs.length }]
  const k = Math.min(10, Math.max(4, Math.ceil(Math.log2(xs.length)) + 1))
  // a round width, when the span and its steps are numbers this machine can hold apart
  const span = hi - lo
  if (Number.isFinite(span)) {
    const w = niceStep(span / k)
    const start = roundTo(Math.floor(lo / w) * w, w)
    const count = Math.max(1, Math.ceil(Number(((hi - start) / w).toPrecision(12))))
    if (w > 0 && Number.isFinite(w) && count <= k + 1) {
      const edges: number[] = []
      for (let i = 0; i <= count; i++) edges.push(roundTo(start + i * w, w))
      if (sane(edges) && edges[0] <= lo && edges[count] >= hi) {
        return fill(edges, xs, (x) => Math.floor(Number(((x - start) / w).toPrecision(12))))
      }
    }
  }
  // else k even columns, worked in halves so ±1e308 stays finite
  const w = hi / k - lo / k
  const edges: number[] = [lo]
  for (let i = 1; i < k; i++) edges.push(lo * (1 - i / k) + hi * (i / k))
  edges.push(hi)
  if (!(w > 0) || !sane(edges)) return [{ lo, hi, n: xs.length }]
  return fill(edges, xs, (x) => Math.floor(x / w - lo / w))
}

/** The Net Promoter Score of a 0..10 scale's answers. */
export function nps(nums: number[]): Nps {
  let promoters = 0, passives = 0, detractors = 0
  for (const x of nums) {
    if (x >= 9) promoters++
    else if (x >= 7) passives++
    else detractors++
  }
  const all = promoters + passives + detractors
  return { promoters, passives, detractors, score: all ? ((promoters - detractors) / all) * 100 : 0 }
}

// ───────────────────────────────────────────────────────────────── summary

function stats(nums: number[]): Pick<ItemSummary, 'mean' | 'median' | 'min' | 'max'> {
  if (!nums.length) return {}
  const s = [...nums].sort((a, b) => a - b)
  const mid = s.length >> 1
  return {
    mean: s.reduce((t, n) => t + n, 0) / s.length,
    median: s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2,
    min: s[0],
    max: s[s.length - 1],
  }
}

/** A calculated variable's column and summary head: its name, or its id. */
export const varHead = (v: Var): string => (typeof v.name === 'string' && v.name.trim() ? v.name : v.id)

/** Each counted response's variables, oldest first (rule 5). */
export function varRows(doc: FormDoc, rs: Response[] = counted(doc)): Array<Record<string, number>> {
  return rs.map((r) => storedVars(doc, r.answers))
}

/** storedVars once per response, however many variable columns ask. */
export function varMemo(doc: FormDoc): (r: Response) => Record<string, number> {
  const memo = new Map<Response, Record<string, number>>()
  return (r) => {
    let v = memo.get(r)
    if (!v) { v = storedVars(doc, r.answers); memo.set(r, v) }
    return v
  }
}

export interface VarSummary {
  v: Var
  n: number
  mean?: number
  median?: number
  min?: number
  max?: number
}

/** One stat block per calculated variable, in its order: mean, median,
 *  lowest and highest over the counted responses. */
export function summarizeVars(doc: FormDoc, filter?: ResultsFilter): VarSummary[] {
  const vars = varsList(doc)
  if (!vars.length) return []
  const rows = varRows(doc, counted(doc, filter))
  return vars.map((v) => {
    const nums = rows.map((r) => r[v.id]).filter((n) => typeof n === 'number' && Number.isFinite(n))
    return { v, n: nums.length, ...stats(nums) }
  })
}

/** One summary per question, in form order, over the responses the filter keeps. */
export function summarize(doc: FormDoc, filter?: ResultsFilter): ItemSummary[] {
  const rs = counted(doc, filter)
  return questions(doc).map((item): ItemSummary => {
    // oldest first, as counted() gives them; `texts` reverses
    const got = rs.map((r) => answerOf(item, r)).filter((a): a is Answer => a !== undefined)
    const out: ItemSummary = { item, answered: got.length }
    switch (item.type) {
      case 'choice':
      case 'dropdown':
      case 'multi': {
        const n = new Map<string, number>()
        for (const a of got) for (const id of Array.isArray(a) ? a : [String(a)]) n.set(id, (n.get(id) ?? 0) + 1)
        out.counts = (item.options ?? []).map((o): OptionCount => ({ id: o.id, label: o.label, n: n.get(o.id) ?? 0 }))
        if (hasOther(item)) {
          out.counts.push({ id: OTHER_ID, label: OTHER_LABEL, n: n.get(OTHER_ID) ?? 0 })
          out.otherTexts = rs.map((r) => otherText(item, r.answers)).filter((x): x is string => x !== undefined).reverse()
        }
        break
      }
      case 'yesno':
        out.counts = [
          { id: 'yes', label: 'Yes', n: got.filter((a) => a === 'yes').length },
          { id: 'no', label: 'No', n: got.filter((a) => a === 'no').length },
        ]
        break
      case 'consent':
        out.counts = [{ id: 'yes', label: 'Agreed', n: got.length }]
        break
      case 'ranking': {
        // an option's rank is its position in the answer, 1 = first
        const sum = new Map<string, number>()
        for (const a of got as string[][]) a.forEach((id, i) => sum.set(id, (sum.get(id) ?? 0) + i + 1))
        out.ranks = !got.length ? [] : (item.options ?? [])
          .map((o): RankMean => ({ id: o.id, label: o.label, mean: (sum.get(o.id) ?? 0) / got.length }))
          // Array.prototype.sort is stable: ties keep the item's order
          .sort((a, b) => a.mean - b.mean)
        break
      }
      case 'matrix': {
        const all = got as MatrixAnswer[]
        out.rows = (item.rows ?? []).map((row): RowSummary => {
          const mine = all.filter((a) => Object.hasOwn(a, row.id)).map((a) => a[row.id])
          return {
            id: row.id, label: row.label, answered: mine.length,
            counts: (item.options ?? []).map((o): OptionCount => ({
              id: o.id, label: o.label, n: mine.filter((x) => (Array.isArray(x) ? x.includes(o.id) : x === o.id)).length,
            })),
          }
        })
        break
      }
      case 'scale':
      case 'rating': {
        const nums = got as number[]
        const { min, max } = item.type === 'rating' ? { min: 1, max: ratingMax(item) } : scaleRange(item)
        out.counts = []
        for (let step = min; step <= max; step++) {
          out.counts.push({ id: String(step), label: String(step), n: nums.filter((x) => x === step).length })
        }
        Object.assign(out, stats(nums))
        if (item.type === 'scale' && min === 0 && max === 10 && nums.length) out.nps = nps(nums)
        break
      }
      case 'number':
        Object.assign(out, stats(got as number[]))
        if (got.length) out.bins = histogram(got as number[])
        break
      case 'text':
      case 'paragraph':
      case 'date':
      case 'time':
      case 'email':
      case 'url':
      case 'phone':
      case 'hidden':
        out.texts = (got as string[]).reverse()
        break
    }
    return out
  })
}

// ───────────────────────────────────────────────────────────────── CSV

/** Rule 4. The characters a spreadsheet treats as the start of a formula. */
const defuse = (s: string): string => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s)

const quote = (s: string): string => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

const text = (s: string): string => quote(defuse(s))

/** `at` is the respondent's clock: any finite number, so it may not be a date. */
export function isoUTC(at: number): string {
  const d = new Date(at)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

interface Column {
  head: string
  cell(r: Response): string
}

/** What a question's column is headed: its label, or its id when it has none.
 *  A hidden field is headed by its name in the link (`param`). A recall
 *  token in a label stays as it is written: an export never changes with
 *  the answers it holds. */
export const headOf = (item: Item): string =>
  item.type === 'hidden' ? (isSafeId(item.param) ? item.param : item.id)
    : typeof item.label === 'string' && item.label.trim() ? item.label : item.id

/** The head of one option's column of a multiple-choice question. */
export const optionHead = (item: Item, o: { label: string }): string => `${headOf(item)}: ${o.label}`

/** The columns every export opens with, before the questions'. */
export const LEAD_HEADS = { response: 'response', submitted: 'submitted', revision: 'revision', language: 'language' } as const

/** Whether the exports carry a `language` column: the form is in several
 *  languages, or a response says which one it was given in. A form in one
 *  language exports exactly as before. */
export const hasLanguageColumn = (doc: FormDoc): boolean =>
  isMultilingual(doc) || counted(doc).some((r) => isLangCode(r.lang))

/** The content language a response was given in, as its code, or ''. Only a
 *  well-formed code: an owner file edited by hand could hold anything. */
export const languageOf = (r: Response): string => (isLangCode(r.lang) ? r.lang : '')

/** Headers made unique, in order: a repeat gains " (2)", " (3)"… An importer
 *  keys columns by name. Shared by the CSV and the bento/dash hand-off. */
export function uniqueHeads(heads: string[]): string[] {
  const used = new Set<string>()
  return heads.map((want) => {
    let head = want
    for (let n = 2; used.has(head); n++) head = `${want} (${n})`
    used.add(head)
    return head
  })
}

function columnsOf(item: Item): Column[] {
  const label = headOf(item)
  // the text typed beside "Other", in a column of its own
  const other: Column[] = hasOther(item)
    ? [{ head: `${label}: ${OTHER_LABEL}`, cell: (r) => text(otherText(item, r.answers) ?? '') }]
    : []
  switch (item.type) {
    case 'multi':
      return [...(item.options ?? []).map((o): Column => ({
        head: `${label}: ${o.label}`,
        cell: (r) => {
          const a = answerOf(item, r)
          return Array.isArray(a) ? (a.includes(o.id) ? 'TRUE' : 'FALSE') : ''
        },
      })), ...other]
    case 'choice':
    case 'dropdown':
      return [{
        head: label,
        cell: (r) => {
          const a = answerOf(item, r)
          if (a === OTHER_ID) return OTHER_LABEL
          return typeof a === 'string' ? text(item.options?.find((o) => o.id === a)?.label ?? a) : ''
        },
      }, ...other]
    case 'yesno':
      return [{ head: label, cell: (r) => { const a = answerOf(item, r); return a === 'yes' ? 'TRUE' : a === 'no' ? 'FALSE' : '' } }]
    case 'consent':
      // not agreeing is no answer, so there is no FALSE to write
      return [{ head: label, cell: (r) => (answerOf(item, r) === 'yes' ? 'TRUE' : '') }]
    case 'ranking':
      return (item.options ?? []).map((o): Column => ({
        head: `${label}: ${o.label}`,
        cell: (r) => {
          const a = answerOf(item, r)
          return Array.isArray(a) ? String(a.indexOf(o.id) + 1) : ''
        },
      }))
    case 'matrix': {
      const name = (id: string): string => item.options?.find((o) => o.id === id)?.label ?? id
      return (item.rows ?? []).map((row): Column => ({
        head: `${label}: ${row.label}`,
        cell: (r) => {
          const a = answerOf(item, r)
          if (!a || typeof a !== 'object' || Array.isArray(a) || !Object.hasOwn(a, row.id)) return ''
          const x = a[row.id]
          return text(Array.isArray(x) ? x.map(name).join('; ') : name(x))
        },
      }))
    }
    case 'signature':
      // the strokes are no use in a spreadsheet: whether it was signed is
      return [{ head: label, cell: (r) => (answerOf(item, r) !== undefined ? 'signed' : '') }]
    case 'file':
      // the name only; the bytes stay in the owner file
      return [{ head: label, cell: (r) => text(readFile(answerOf(item, r))?.name ?? '') }]
    case 'number':
    case 'scale':
    case 'rating':
      // String(number) is the plain form: "." decimals, no grouping
      return [{ head: label, cell: (r) => { const a = answerOf(item, r); return typeof a === 'number' ? String(a) : '' } }]
    default:
      return [{ head: label, cell: (r) => { const a = answerOf(item, r); return typeof a === 'string' ? text(a) : '' } }]
  }
}

/**
 * Every response the filter keeps (by default: every one not a test) as CSV: RFC 4180 quoting, CRLF line ends, a header
 * row, one row per response (oldest first). Headers are made unique, since an
 * importer keys columns by name.
 */
export function toCSV(doc: FormDoc, filter?: ResultsFilter): string {
  const varsFor = varMemo(doc)
  const cols: Column[] = [
    { head: LEAD_HEADS.response, cell: (r) => text(String(r.rid)) },
    { head: LEAD_HEADS.submitted, cell: (r) => isoUTC(r.at) },
    { head: LEAD_HEADS.revision, cell: (r) => text(String(r.rev)) },
    ...(hasLanguageColumn(doc) ? [{ head: LEAD_HEADS.language, cell: (r: Response) => text(languageOf(r)) }] : []),
    ...questions(doc).flatMap(columnsOf),
    ...varsList(doc).map((v): Column => ({ head: varHead(v), cell: (r) => String(varsFor(r)[v.id] ?? '') })),
  ]
  const heads = uniqueHeads(cols.map((c) => c.head)).map(text)
  const lines = [heads.join(',')]
  for (const r of counted(doc, filter)) lines.push(cols.map((c) => c.cell(r)).join(','))
  return lines.join('\r\n') + '\r\n'
}
