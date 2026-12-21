// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What the owner reads out of the responses: a summary per question and a
// CSV of everything. Pure; no DOM.
//
// Rules this module holds:
//
//   1. A TEST RESPONSE IS NEVER COUNTED. counted() is the one filter, and the
//      summary and the export both start from it.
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

import { OTHER_ID, questions, responseList } from './model.ts'
import type { Answer, FormDoc, Item, MatrixAnswer, Response, Var } from './model.ts'
import type { ItemSummary, OptionCount, RankMean, RowSummary } from './contract.ts'
import { cleanAnswer, hasOther, otherText, ratingMax, scaleRange, storedVars, varsList } from './logic.ts'

/** The fixed rows of the summary. English here (this module is pure); a view
 *  translates them by id. The CSV uses OTHER_LABEL as it is. */
export const OTHER_LABEL = 'Other'

/** The responses a summary counts: every one not marked as a test, oldest first. */
export function counted(doc: FormDoc): Response[] {
  return responseList(doc).filter((r) => r.test !== true)
}

/** A response's answer to one question, cleaned (rule 2), or undefined. */
export const answerOf = (item: Item, r: Response): Answer | undefined => {
  const a = r.answers
  return a && typeof a === 'object' && Object.hasOwn(a, item.id) ? cleanAnswer(item, a[item.id]) : undefined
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
export function summarizeVars(doc: FormDoc): VarSummary[] {
  const vars = varsList(doc)
  if (!vars.length) return []
  const rows = varRows(doc)
  return vars.map((v) => {
    const nums = rows.map((r) => r[v.id]).filter((n) => typeof n === 'number' && Number.isFinite(n))
    return { v, n: nums.length, ...stats(nums) }
  })
}

/** One summary per question, in form order. */
export function summarize(doc: FormDoc): ItemSummary[] {
  const rs = counted(doc)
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
        break
      }
      case 'number':
        Object.assign(out, stats(got as number[]))
        break
      case 'text':
      case 'paragraph':
      case 'date':
      case 'time':
      case 'email':
      case 'url':
      case 'phone':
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

/** What a question's column is headed: its label, or its id when it has none. */
export const headOf = (item: Item): string =>
  typeof item.label === 'string' && item.label.trim() ? item.label : item.id

/** The head of one option's column of a multiple-choice question. */
export const optionHead = (item: Item, o: { label: string }): string => `${headOf(item)}: ${o.label}`

/** The columns every export opens with, before the questions'. */
export const LEAD_HEADS = { response: 'response', submitted: 'submitted', revision: 'revision' } as const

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
 * Every counted response as CSV: RFC 4180 quoting, CRLF line ends, a header
 * row, one row per response (oldest first). Headers are made unique, since an
 * importer keys columns by name.
 */
export function toCSV(doc: FormDoc): string {
  const varsFor = varMemo(doc)
  const cols: Column[] = [
    { head: LEAD_HEADS.response, cell: (r) => text(String(r.rid)) },
    { head: LEAD_HEADS.submitted, cell: (r) => isoUTC(r.at) },
    { head: LEAD_HEADS.revision, cell: (r) => text(String(r.rev)) },
    ...questions(doc).flatMap(columnsOf),
    ...varsList(doc).map((v): Column => ({ head: varHead(v), cell: (r) => String(varsFor(r)[v.id] ?? '') })),
  ]
  const heads = uniqueHeads(cols.map((c) => c.head)).map(text)
  const lines = [heads.join(',')]
  for (const r of counted(doc)) lines.push(cols.map((c) => c.cell(r)).join(','))
  return lines.join('\r\n') + '\r\n'
}
